//! Builds a REAL Valar delegation proof (ZKP1, Halo2) for real testnet notes.
//! Usage: prove <chain.bin> <wallet data.sqlite (zecd)>   ; env ZPV_MNEMONIC (testnet only)
use anyhow::{bail, Context, Result};
use rayon::prelude::*;
use voting_circuits::delegation::{
    build_delegation_bundle, build_sentinel_list, create_delegation_proof, verify_delegation_proof,
    ImtError, ImtProofData, ImtProvider, RealNoteInput,
};
use voting_circuits::ff::{Field, PrimeField};
use voting_circuits::rand::rngs::OsRng;
use voting_crypto_deps::incrementalmerkletree::{Hashable, Level};
use voting_crypto_deps::orchard::{
    keys::{Diversifier, FullViewingKey, Scope, SpendingKey},
    note::{ExtractedNoteCommitment, Note, NoteVersion, RandomSeed, Rho},
    tree::{MerkleHashOrchard, MerklePath},
    value::NoteValue,
};
use voting_crypto_deps::pasta_curves::pallas;
use voting_crypto_deps::zip32::AccountId;

struct RealImt {
    ranges: Vec<[pallas::Base; 3]>,
    levels: Vec<Vec<pallas::Base>>,
    empty: [pallas::Base; imt_tree::TREE_DEPTH],
    root: pallas::Base,
}
impl RealImt {
    fn build(real: &[pallas::Base]) -> Result<Self> {
        let mut nfs = build_sentinel_list();
        nfs.extend_from_slice(real);
        nfs.sort();
        nfs.dedup();
        if nfs.len() % 2 == 0 {
            let pad = (2u64..).map(pallas::Base::from).find(|c| nfs.binary_search(c).is_err()).unwrap();
            let at = nfs.binary_search(&pad).unwrap_err();
            nfs.insert(at, pad);
        }
        let ranges = imt_tree::build_punctured_ranges(&nfs);
        imt_tree::verify_punctured_range_spans(&ranges)?;
        let leaves = imt_tree::commit_punctured_ranges(&ranges);
        let empty = imt_tree::precompute_empty_hashes();
        let (root, levels) = imt_tree::build_levels(leaves, &empty, imt_tree::TREE_DEPTH);
        Ok(Self { ranges, levels, empty, root })
    }
}
impl ImtProvider for RealImt {
    fn root(&self) -> pallas::Base { self.root }
    fn non_membership_proof(&self, nf: pallas::Base) -> Result<ImtProofData, ImtError> {
        let idx = imt_tree::find_punctured_range_for_value(&self.ranges, nf)
            .ok_or_else(|| ImtError("nullifier is in the spent set (note already spent)".into()))?;
        let mut path = [pallas::Base::zero(); imt_tree::TREE_DEPTH];
        let mut pos = idx;
        for (level, s) in path.iter_mut().enumerate() {
            let sib = pos ^ 1;
            *s = if sib < self.levels[level].len() { self.levels[level][sib] } else { self.empty[level] };
            pos >>= 1;
        }
        Ok(ImtProofData { root: self.root, nf_bounds: self.ranges[idx], leaf_pos: idx as u32, path })
    }
}

fn rd(f: &mut &[u8], n: usize) -> Vec<u8> { let (a, b) = f.split_at(n); *f = b; a.to_vec() }

fn main() -> Result<()> {
    let a: Vec<String> = std::env::args().collect();
    let chain = std::fs::read(a.get(1).context("chain.bin")?)?;
    let dbp = a.get(2).context("data.sqlite")?;
    let mnemonic = std::env::var("ZPV_MNEMONIC").context("ZPV_MNEMONIC")?;
    let mut f = &chain[..];
    let height = u64::from_le_bytes(rd(&mut f, 8).try_into().unwrap());
    let ncmx = u64::from_le_bytes(rd(&mut f, 8).try_into().unwrap()) as usize;
    let cmx: Vec<[u8; 32]> = (0..ncmx).map(|_| rd(&mut f, 32).try_into().unwrap()).collect();
    let nnf = u64::from_le_bytes(rd(&mut f, 8).try_into().unwrap()) as usize;
    let nfs: Vec<pallas::Base> = (0..nnf)
        .map(|_| {
            let b: [u8; 32] = rd(&mut f, 32).try_into().unwrap();
            Option::from(pallas::Base::from_repr(b)).context("bad nullifier")
        })
        .collect::<Result<_>>()?;
    println!("snapshot height {height}: {ncmx} Ironwood commitments, {nnf} nullifiers");

    // --- commitment tree (depth 32), keeping every level ---
    let t = std::time::Instant::now();
    let mut level: Vec<MerkleHashOrchard> = cmx
        .par_iter()
        .map(|c| {
            let e = Option::from(ExtractedNoteCommitment::from_bytes(c)).expect("cmx");
            MerkleHashOrchard::from_cmx(&e)
        })
        .collect();
    let mut levels = vec![];
    for l in 0..32u8 {
        if level.len() % 2 == 1 { level.push(MerkleHashOrchard::empty_root(Level::from(l))); }
        let next: Vec<_> = level.par_chunks(2).map(|p| MerkleHashOrchard::combine(Level::from(l), &p[0], &p[1])).collect();
        levels.push(std::mem::replace(&mut level, next));
    }
    let root = level[0];
    let nc_root = pallas::Base::from_repr(root.to_bytes()).unwrap();
    println!("commitment tree built in {:?}", t.elapsed());

    // --- nullifier tree ---
    let t = std::time::Instant::now();
    let imt = RealImt::build(&nfs)?;
    println!("nullifier tree built in {:?}", t.elapsed());

    // --- keys ---
    let mut seed = [0u8; 64];
    pbkdf2::pbkdf2::<hmac::Hmac<sha2::Sha512>>(mnemonic.trim().as_bytes(), b"mnemonic", 2048, &mut seed)
        .map_err(|e| anyhow::anyhow!("{e}"))?;
    let sk = SpendingKey::from_zip32_seed(&seed, 1, AccountId::ZERO).map_err(|e| anyhow::anyhow!("{e:?}"))?;
    let fvk: FullViewingKey = (&sk).into();

    // --- notes from the wallet DB ---
    let db = rusqlite::Connection::open(dbp)?;
    let mut st = db.prepare("select diversifier, value, rho, rseed, commitment_tree_position, recipient_key_scope from ironwood_received_notes")?;
    let rows: Vec<(Vec<u8>, i64, Vec<u8>, Vec<u8>, i64, i64)> = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?
        .collect::<Result<_, _>>()?;
    let mut inputs = vec![];
    let mut total = 0u64;
    for (d, v, rho, rseed, pos, scope_i) in rows {
        let scope = if scope_i == 0 { Scope::External } else { Scope::Internal };
        let div = Diversifier::from_bytes(d.try_into().unwrap());
        let recipient = fvk.to_ivk(scope).address(div);
        let rho = Option::<Rho>::from(Rho::from_bytes(&rho.try_into().unwrap())).context("rho")?;
        let rseed = Option::<RandomSeed>::from(RandomSeed::from_bytes(rseed.try_into().unwrap(), &rho)).context("rseed")?;
        let note = Option::<Note>::from(Note::from_parts(recipient, NoteValue::from_raw(v as u64), rho, rseed, NoteVersion::V3)).context("note")?;
        let got = ExtractedNoteCommitment::from(note.commitment()).to_bytes();
        if got != cmx[pos as usize] {
        let nf = pallas::Base::from_repr(note.nullifier(&fvk).to_bytes()).unwrap();
        if nfs.contains(&nf) { println!("  note {v} zat @ {pos}: SPENT at snapshot, skipped"); continue; }
        // Merkle path from the kept levels
        let mut auth = [MerkleHashOrchard::empty_leaf(); 32];
        let mut p = pos as usize;
        for l in 0..32 {
            let sib = p ^ 1;
            auth[l] = if sib < levels[l].len() { levels[l][sib] } else { MerkleHashOrchard::empty_root(Level::from(l as u8)) };
            p >>= 1;
        }
        let imt_proof = imt.non_membership_proof(nf).map_err(|e| anyhow::anyhow!("{e}"))?;
        println!("  note {v} zat @ {pos}: unspent, chain commitment matches, IMT proof ok");
        total += v as u64;
        inputs.push(RealNoteInput { note, fvk: fvk.clone(), merkle_path: MerklePath::from_parts(pos as u32, auth), imt_proof, scope });
        if inputs.len() == 5 { break; }
    }
    if inputs.is_empty() { bail!("no unspent notes"); }
    println!("proving over {} notes, {} zat total", inputs.len(), total);

    let mut rng = OsRng;
    let bundle = build_delegation_bundle(
        inputs,
        &fvk,
        voting_crypto_deps::pasta_curves::pallas::Scalar::random(&mut rng),
        fvk.address_at(1u32, Scope::External),
        pallas::Base::random(&mut rng),
        nc_root,
        pallas::Base::random(&mut rng),
        &imt,
        &mut rng,
        None,
    )
    .map_err(|e| anyhow::anyhow!("{e:?}"))?;
    {
        use voting_crypto_deps::halo2_proofs::dev::MockProver;
        let pi = bundle.instance.to_halo2_instance();
        let mp = MockProver::run(voting_circuits::delegation::K, &bundle.circuit, vec![pi]).unwrap();
        match mp.verify() { Ok(()) => println!("MockProver: all constraints satisfied"), Err(e) => { println!("MockProver: {} failures", e.len()); for x in e.iter().take(6) { println!("  {x:?}"); } } }
    }
    let t = std::time::Instant::now();
    let proof = create_delegation_proof(bundle.circuit, &bundle.instance).map_err(|e| anyhow::anyhow!("{e:?}"))?;
    println!("PROOF created: {} bytes in {:?}", proof.len(), t.elapsed());
    verify_delegation_proof(&proof, &bundle.instance).map_err(|e| anyhow::anyhow!("{e}"))?;
    println!("PROOF VERIFIED against nc_root and nullifier-tree root");
    Ok(())
}
