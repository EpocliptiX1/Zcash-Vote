//! FULL LOCAL TALLY with Valar's circuits: delegation (ZKP1) -> vote proof (ZKP2, El Gamal shares)
//! -> share reveal (ZKP3) -> homomorphic tally decrypted by a 3-of-5 threshold election key.
//! Real voters come from a zecd wallet + chain.bin; simulated voters use synthetic notes (labelled).
//! Usage: tally <chain.bin> <real-voter-name>:<zecd data.sqlite>:<ENVVAR>:<choice> ... [--sim name:zat:choice ...]
use anyhow::{bail, Context, Result};
use rayon::prelude::*;
use std::collections::HashSet;
use voting_circuits::delegation::{
    build_delegation_bundle, build_sentinel_list, create_delegation_proof, verify_delegation_proof,
    ImtError, ImtProofData, ImtProvider, RealNoteInput, SpacedLeafImtProvider,
};
use voting_circuits::ff::{Field, PrimeField};
use voting_circuits::group::{Curve, Group, GroupEncoding};
use voting_circuits::rand::rngs::OsRng;
use voting_circuits::rand::Rng;
use voting_circuits::share_reveal::{build_share_reveal, create_share_reveal_proof, share_reveal_cached_keys};
use voting_circuits::vote_proof::{build_vote_proof_from_delegation, verify_vote_proof};
use voting_circuits::{spend_auth_g_affine, MAX_PROPOSAL_AUTHORITY};
use voting_crypto_deps::halo2_proofs::{plonk::{verify_proof, SingleVerifier}, transcript::{Blake2bRead, Challenge255}};
use voting_crypto_deps::incrementalmerkletree::{Hashable, Level};
use voting_crypto_deps::orchard::{
    keys::{Diversifier, FullViewingKey, Scope, SpendingKey},
    note::{ExtractedNoteCommitment, Note, NoteVersion, RandomSeed, Rho},
    tree::{MerkleHashOrchard, MerklePath},
    value::NoteValue,
};
use voting_crypto_deps::pasta_curves::{arithmetic::CurveAffine, pallas, vesta};
use voting_crypto_deps::zip32::AccountId;
use vote_commitment_tree::MemoryTreeServer;

const MERKLE_DEPTH: usize = 32;
const BALLOT: u64 = 12_500_000;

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

/// Create an Ironwood V3 note using only public APIs.
fn make_note(
    recipient: voting_crypto_deps::orchard::Address,
    value: NoteValue,
    rng: &mut impl Rng,
) -> Note {
    // Generate a random nullifier for rho.
    loop {
        let mut rho_bytes = [0u8; 32];
        rng.fill_bytes(&mut rho_bytes);
        let rho = Rho::from_bytes(&rho_bytes);
        if bool::from(rho.is_none()) {
            continue;
        }
        let rho = rho.unwrap();
        let mut rseed_bytes = [0u8; 32];
        rng.fill_bytes(&mut rseed_bytes);
        let rseed = RandomSeed::from_bytes(rseed_bytes, &rho);
        if bool::from(rseed.is_none()) {
            continue;
        }
        let note = Note::from_parts(recipient, value, rho, rseed.unwrap(), NoteVersion::V3);
        if bool::from(note.is_some()) {
            return note.unwrap();
        }
    }
}

/// Get the nullifier of a note as a pallas::Base field element.
fn nullifier_base(note: &Note, fvk: &FullViewingKey) -> pallas::Base {
    pallas::Base::from_repr(note.nullifier(fvk).to_bytes()).unwrap()
}

/// Helper: create 1-4 real note inputs with a shared Merkle tree and anchor.
fn make_real_note_inputs(
    fvk: &FullViewingKey,
    values: &[u64],
    imt_provider: &impl ImtProvider,
    rng: &mut impl Rng,
) -> (Vec<RealNoteInput>, pallas::Base) {
    let n = values.len();
    assert!((1..=4).contains(&n));

    let recipient = fvk.address_at(0u32, Scope::External);
    let mut notes = Vec::with_capacity(n);
    for &v in values {
        notes.push(make_note(recipient, NoteValue::from_raw(v), rng));
    }

    let empty_leaf = MerkleHashOrchard::empty_leaf();
    let mut leaves = [empty_leaf; 4];
    for (i, note) in notes.iter().enumerate() {
        let cmx = ExtractedNoteCommitment::from(note.commitment());
        leaves[i] = MerkleHashOrchard::from_cmx(&cmx);
    }

    let l1_0 = MerkleHashOrchard::combine(Level::from(0), &leaves[0], &leaves[1]);
    let l1_1 = MerkleHashOrchard::combine(Level::from(0), &leaves[2], &leaves[3]);
    let l2_0 = MerkleHashOrchard::combine(Level::from(1), &l1_0, &l1_1);

    let mut current = l2_0;
    for level in 2..MERKLE_DEPTH {
        let sibling = MerkleHashOrchard::empty_root(Level::from(level as u8));
        current = MerkleHashOrchard::combine(Level::from(level as u8), &current, &sibling);
    }
    let nc_root = pallas::Base::from_repr(current.to_bytes())
        .expect("MerkleHashOrchard always contains a valid field element");

    let l1 = [l1_0, l1_1];
    let mut inputs = Vec::with_capacity(n);
    for (i, note) in notes.into_iter().enumerate() {
        let mut auth_path = [MerkleHashOrchard::empty_leaf(); MERKLE_DEPTH];
        auth_path[0] = leaves[i ^ 1];
        auth_path[1] = l1[1 - (i >> 1)];
        for level in 2..MERKLE_DEPTH {
            auth_path[level] = MerkleHashOrchard::empty_root(Level::from(level as u8));
        }
        let merkle_path = MerklePath::from_parts(i as u32, auth_path);

        let nf = nullifier_base(&note, fvk);
        let imt_proof = imt_provider
            .non_membership_proof(nf)
            .expect("non_membership_proof");

        inputs.push(RealNoteInput {
            note,
            fvk: fvk.clone(),
            merkle_path,
            imt_proof,
            scope: Scope::External,
        });
    }

    (inputs, nc_root)
}


struct Ev { kind: &'static str, who: String, text: String, ok: bool }
fn jstr(s: &str) -> String { format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))}
fn hx(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
fn rd(f: &mut &[u8], n: usize) -> Vec<u8> { let (a, b) = f.split_at(n); *f = b; a.to_vec() }

struct Voter { name: String, real: bool, hotkey: SpendingKey, van_rand: pallas::Base, total_zat: u64, choice: u64 }

fn random_sk() -> SpendingKey {
    loop { let mut b = [0u8; 32]; OsRng.fill_bytes(&mut b); if let Some(sk) = Option::<SpendingKey>::from(SpendingKey::from_bytes(b)) { return sk; } }
}

fn main() -> Result<()> {
    let a: Vec<String> = std::env::args().collect();
    let chain = std::fs::read(a.get(1).context("chain.bin")?)?;
    // ---- chain data / trees (real voters) ----
    let mut f = &chain[..];
    let height = u64::from_le_bytes(rd(&mut f, 8).try_into().unwrap());
    let ncmx = u64::from_le_bytes(rd(&mut f, 8).try_into().unwrap()) as usize;
    let cmx: Vec<[u8; 32]> = (0..ncmx).map(|_| rd(&mut f, 32).try_into().unwrap()).collect();
    let nnf = u64::from_le_bytes(rd(&mut f, 8).try_into().unwrap()) as usize;
    let nfs: Vec<pallas::Base> = (0..nnf).map(|_| { let b: [u8; 32] = rd(&mut f, 32).try_into().unwrap(); Option::from(pallas::Base::from_repr(b)).context("bad nf") }).collect::<Result<_>>()?;
    println!("== Zcash testnet snapshot: height {height}, {ncmx} Ironwood commitments, {nnf} nullifiers");
    let mut level: Vec<MerkleHashOrchard> = cmx.par_iter().map(|c| MerkleHashOrchard::from_cmx(&Option::<ExtractedNoteCommitment>::from(ExtractedNoteCommitment::from_bytes(c)).expect("cmx"))).collect();
    let mut levels = vec![];
    for l in 0..32u8 {
        if level.len() % 2 == 1 { level.push(MerkleHashOrchard::empty_root(Level::from(l))); }
        let next: Vec<_> = level.par_chunks(2).map(|p| MerkleHashOrchard::combine(Level::from(l), &p[0], &p[1])).collect();
        levels.push(std::mem::replace(&mut level, next));
    }
    let nc_root = pallas::Base::from_repr(level[0].to_bytes()).unwrap();
    let imt = RealImt::build(&nfs)?;

    // ---- round setup: one election-authority key (replaces Valar's validator DKG) ----
    let mut rng = OsRng;
    // Distributed key generation (Feldman VSS, no dealer): N trustees each deal a random polynomial of degree T-1.
    // The election secret key is the sum of the constant terms and is NEVER held by anyone or computed anywhere.
    const N_TR: usize = 5;
    const T_TR: usize = 3;
    let g_pt = pallas::Point::from(spend_auth_g_affine());
    let polys: Vec<Vec<pallas::Scalar>> = (0..N_TR).map(|_| (0..T_TR).map(|_| pallas::Scalar::random(&mut rng)).collect()).collect();
    let comms: Vec<Vec<pallas::Point>> = polys.iter().map(|p| p.iter().map(|a| g_pt * a).collect()).collect();
    let eval = |p: &Vec<pallas::Scalar>, x: u64| -> pallas::Scalar { let xs = pallas::Scalar::from(x); p.iter().rev().fold(pallas::Scalar::zero(), |acc, a| acc * xs + a) };
    let mut dkg_ok = true;
    for i in 0..N_TR { for j in 1..=N_TR as u64 {
        let share = eval(&polys[i], j);
        let mut rhs = pallas::Point::identity();
        let mut xp = pallas::Scalar::one();
        for k in 0..T_TR { rhs += comms[i][k] * xp; xp *= pallas::Scalar::from(j); }
        if g_pt * share != rhs { dkg_ok = false; }
    } }
    let trustee_share: Vec<pallas::Scalar> = (1..=N_TR as u64).map(|j| (0..N_TR).map(|i| eval(&polys[i], j)).fold(pallas::Scalar::zero(), |a, b| a + b)).collect();
    let ea_pk = comms.iter().map(|c| c[0]).fold(pallas::Point::identity(), |a, b| a + b).to_affine();
    drop(polys);
    // Lagrange coefficient at 0 for trustee j within the chosen subset
    let lagrange = |ids: &[u64], j: u64| -> pallas::Scalar {
        let mut num = pallas::Scalar::one(); let mut den = pallas::Scalar::one();
        for &m in ids { if m != j { num *= pallas::Scalar::from(m); den *= pallas::Scalar::from(m) - pallas::Scalar::from(j); } }
        num * Option::<pallas::Scalar>::from(den.invert()).unwrap()
    };
    println!("== Threshold key: {T_TR}-of-{N_TR} trustees, all {} dealt shares verified (nobody holds the full key)", N_TR * N_TR);
    let round_id = pallas::Base::random(&mut rng);
    const PROPOSAL: u64 = 1;
    println!("== Round set up: proposal {PROPOSAL}, choices 1=YES 2=NO, 3-of-5 threshold election key");

    // ---- delegation per voter ----
    let mut evs: Vec<Ev> = vec![];
    evs.push(Ev { kind: "ok", who: "keys".into(), text: format!("Election key generated by {N_TR} trustees with no dealer (Feldman VSS); {T_TR} must cooperate to decrypt. All {} dealt shares verified: {}. In this demo the trustees are simulated in one process.", N_TR * N_TR, dkg_ok), ok: dkg_ok });
    let mut voters: Vec<Voter> = vec![];
    let mut van_leaves: Vec<pallas::Base> = vec![];
    let mut nullset: HashSet<[u8; 32]> = HashSet::new();
    let mut real_args = vec![]; let mut sim_args = vec![];
    let mut sim = false;
    for x in a.iter().skip(2) { if x == "--sim" { sim = true; continue; } if sim { sim_args.push(x.clone()) } else { real_args.push(x.clone()) } }

    for spec in real_args {
        let p: Vec<&str> = spec.split('|').collect();
        let (name, dbp, envv, choice) = (p[0].to_string(), p[1], p[2], p[3].parse::<u64>()?);
        let mnemonic = std::env::var(envv).with_context(|| envv.to_string())?;
        let mut seed = [0u8; 64];
        pbkdf2::pbkdf2::<hmac::Hmac<sha2::Sha512>>(mnemonic.trim().as_bytes(), b"mnemonic", 2048, &mut seed).map_err(|e| anyhow::anyhow!("{e}"))?;
        let sk = SpendingKey::from_zip32_seed(&seed, 1, AccountId::ZERO).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let fvk: FullViewingKey = (&sk).into();
        let db = rusqlite::Connection::open(dbp)?;
        let mut st = db.prepare("select diversifier, value, rho, rseed, commitment_tree_position, recipient_key_scope from ironwood_received_notes")?;
        let rows: Vec<(Vec<u8>, i64, Vec<u8>, Vec<u8>, i64, i64)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?.collect::<Result<_, _>>()?;
        let mut inputs = vec![]; let mut total = 0u64;
        for (d, v, rho, rseed, pos, scope_i) in rows {
            let scope = if scope_i == 0 { Scope::External } else { Scope::Internal };
            let recipient = fvk.to_ivk(scope).address(Diversifier::from_bytes(d.try_into().unwrap()));
            let rho = Option::<Rho>::from(Rho::from_bytes(&rho.try_into().unwrap())).context("rho")?;
            let rseed = Option::<RandomSeed>::from(RandomSeed::from_bytes(rseed.try_into().unwrap(), &rho)).context("rseed")?;
            let note = Option::<Note>::from(Note::from_parts(recipient, NoteValue::from_raw(v as u64), rho, rseed, NoteVersion::V3)).context("note")?;
            if ExtractedNoteCommitment::from(note.commitment()).to_bytes() != cmx[pos as usize] { bail!("{name}: note commitment does not match chain"); }
            let nf = pallas::Base::from_repr(note.nullifier(&fvk).to_bytes()).unwrap();
            if nfs.contains(&nf) { continue; }
            let mut auth = [MerkleHashOrchard::empty_leaf(); 32];
            let mut q = pos as usize;
            for l in 0..32 { let sib = q ^ 1; auth[l] = if sib < levels[l].len() { levels[l][sib] } else { MerkleHashOrchard::empty_root(Level::from(l as u8)) }; q >>= 1; }
            let imt_proof = imt.non_membership_proof(nf).map_err(|e| anyhow::anyhow!("{e}"))?;
            total += v as u64;
            inputs.push(RealNoteInput { note, fvk: fvk.clone(), merkle_path: MerklePath::from_parts(pos as u32, auth), imt_proof, scope });
            if inputs.len() == 5 { break; }
        }
        if total < BALLOT { println!("-- {name}: only {total} zat unspent, below one ballot ({BALLOT}); skipped"); continue; }
        let hotkey = random_sk();
        let hk_fvk: FullViewingKey = (&hotkey).into();
        let van_rand = pallas::Base::random(&mut rng);
        let bundle = build_delegation_bundle(inputs, &fvk, pallas::Scalar::random(&mut rng), hk_fvk.address_at(0u32, Scope::External), round_id, nc_root, van_rand, &imt, &mut rng, None).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let proof = create_delegation_proof(bundle.circuit, &bundle.instance).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        verify_delegation_proof(&proof, &bundle.instance).map_err(|e| anyhow::anyhow!("{e}"))?;
        println!("[REAL ] {name}: delegation proof verified against the testnet roots ({} ballots, amount not revealed)", total / BALLOT);
        evs.push(Ev { kind: "real", who: name.clone(), text: format!("Delegation proof (ZKP1) verified: unspent Zcash testnet balance of at least one ballot, checked against the real testnet note tree and spent-nullifier tree. {} bytes.", proof.len()), ok: true });
        van_leaves.push(bundle.instance.van_comm);
        voters.push(Voter { name, real: true, hotkey, van_rand, total_zat: total, choice });
    }
    for spec in sim_args {
        let p: Vec<&str> = spec.split(':').collect();
        let (name, zat, choice) = (p[0].to_string(), p[1].parse::<u64>()?, p[2].parse::<u64>()?);
        // synthetic notes in a throwaway tree (NOT the real testnet chain)
        let sk = SpendingKey::from_bytes([9; 32]).unwrap();
        let fvk: FullViewingKey = (&sk).into();
        let simimt = SpacedLeafImtProvider::new();
        let (inputs, sroot) = make_real_note_inputs(&fvk, &[zat], &simimt, &mut rng);
        let hotkey = random_sk();
        let hk_fvk: FullViewingKey = (&hotkey).into();
        let van_rand = pallas::Base::random(&mut rng);
        let bundle = build_delegation_bundle(inputs, &fvk, pallas::Scalar::random(&mut rng), hk_fvk.address_at(0u32, Scope::External), round_id, sroot, van_rand, &simimt, &mut rng, None).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let proof = create_delegation_proof(bundle.circuit, &bundle.instance).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        verify_delegation_proof(&proof, &bundle.instance).map_err(|e| anyhow::anyhow!("{e}"))?;
        println!("[SIMUL] {name}: delegation proof verified against a SYNTHETIC tree ({} ballots)", zat / BALLOT);
        evs.push(Ev { kind: "simulated", who: name.clone(), text: format!("Delegation proof (ZKP1) verified, but against a SYNTHETIC note tree (this voter has no real testnet funds). {} bytes.", proof.len()), ok: true });
        van_leaves.push(bundle.instance.van_comm);
        voters.push(Voter { name, real: false, hotkey, van_rand, total_zat: zat, choice });
    }
    if voters.is_empty() { bail!("no voters"); }

    // ---- vote commitment tree: register VANs ----
    let mut tree = MemoryTreeServer::empty();
    let mut van_pos = vec![];
    for l in &van_leaves { van_pos.push(tree.append(*l).map_err(|e| anyhow::anyhow!("{e:?}"))?); }
    tree.checkpoint(1).map_err(|e| anyhow::anyhow!("{e:?}"))?;
    let root1 = tree.root_at_height(1).context("root1")?;

    // ---- ZKP2: each voter casts one encrypted, anonymous vote ----
    struct Cast { name: String, choice: u64, vc_pos: u64, share_comms: [pallas::Base; 16], blinds: [pallas::Base; 16], enc: Vec<([u8; 32], [u8; 32])>, vote_commitment: pallas::Base }
    let mut casts = vec![];
    for (i, v) in voters.iter().enumerate() {
        let path = tree.path(van_pos[i], 1).context("van path")?;
        let auth: [pallas::Base; 24] = core::array::from_fn(|k| path.auth_path()[k].inner());
        let t = std::time::Instant::now();
        let vb = build_vote_proof_from_delegation(&v.hotkey, 0, v.total_zat, v.van_rand, round_id, auth, van_pos[i] as u32, 1, PROPOSAL, v.choice, ea_pk, pallas::Scalar::random(&mut rng), MAX_PROPOSAL_AUTHORITY, false).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        verify_vote_proof(&vb.proof, &vb.instance).map_err(|e| anyhow::anyhow!("{e}"))?;
        if vb.instance.vote_comm_tree_root != root1 { bail!("vote root mismatch"); }
        if !nullset.insert(vb.instance.van_nullifier.to_repr()) { bail!("double vote detected"); }
        let nvc = tree.append(vb.instance.vote_authority_note_new).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let _ = nvc;
        let vc_pos = tree.append(vb.instance.vote_commitment).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        println!("[{}] {}: vote proof verified in {:?} (choice and weight hidden, nullifier fresh)", if v.real {"REAL "} else {"SIMUL"}, v.name, t.elapsed());
        evs.push(Ev { kind: if v.real {"real"} else {"simulated"}, who: v.name.clone(), text: format!("Vote proof (ZKP2) verified in {:?}. Public: vote nullifier {}. Hidden: which voter, the choice, the weight.", t.elapsed(), hx(&vb.instance.van_nullifier.to_repr())), ok: true });
        casts.push(Cast { name: v.name.clone(), choice: v.choice, vc_pos, share_comms: vb.share_comms, blinds: vb.share_blinds, enc: vb.encrypted_shares.iter().map(|e| (e.c1, e.c2)).collect(), vote_commitment: vb.instance.vote_commitment });
    }
    tree.checkpoint(2).map_err(|e| anyhow::anyhow!("{e:?}"))?;
    let root2 = tree.root_at_height(2).context("root2")?;

    // double-vote attempt: replay voter 0's VAN spend (must hit the same nullifier)
    {
        let v = &voters[0];
        let path = tree.path(van_pos[0], 1).context("path")?;
        let auth: [pallas::Base; 24] = core::array::from_fn(|k| path.auth_path()[k].inner());
        let again = build_vote_proof_from_delegation(&v.hotkey, 0, v.total_zat, v.van_rand, round_id, auth, van_pos[0] as u32, 1, PROPOSAL, 2, ea_pk, pallas::Scalar::random(&mut rng), MAX_PROPOSAL_AUTHORITY, false).map_err(|e| anyhow::anyhow!("{e:?}"))?;
        let rej = nullset.contains(&again.instance.van_nullifier.to_repr());
        println!("[CHECK] second vote by {} => nullifier already used: {}", v.name, if rej { "REJECTED" } else { "ACCEPTED (BUG)" });
        evs.push(Ev { kind: "check", who: "attack".into(), text: "Same voter votes a second time: the vote nullifier repeats, the second vote is rejected.".into(), ok: rej });
    }

    // ---- ZKP3: reveal every share, tally by choice ----
    let (sp, _pk, svk) = share_reveal_cached_keys().map_err(|e| anyhow::anyhow!("{e:?}"))?;
    let mut sums: std::collections::BTreeMap<u64, (pallas::Point, pallas::Point)> = Default::default();
    let mut share_nulls: HashSet<[u8; 32]> = HashSet::new();
    let t = std::time::Instant::now();
    let mut nreveal = 0;
    for c in &casts {
        let path = tree.path(c.vc_pos, 2).context("vc path")?;
        let auth: [pallas::Base; 24] = core::array::from_fn(|k| path.auth_path()[k].inner());
        for i in 0..16usize {
            let c1: pallas::Affine = Option::from(pallas::Affine::from_bytes(&c.enc[i].0)).context("c1")?;
            let c2: pallas::Affine = Option::from(pallas::Affine::from_bytes(&c.enc[i].1)).context("c2")?;
            let (c1c, c2c) = (c1.coordinates().unwrap(), c2.coordinates().unwrap());
            let sb = build_share_reveal(auth, c.vc_pos as u32, c.share_comms, c.blinds[i], *c1c.x(), *c2c.x(), *c1c.y(), *c2c.y(), i as u32, pallas::Base::from(PROPOSAL), pallas::Base::from(c.choice), round_id);
            if sb.instance.vote_comm_tree_root != root2 { bail!("reveal root mismatch"); }
            let proof = create_share_reveal_proof(sb.circuit, &sb.instance).map_err(|e| anyhow::anyhow!("{e:?}"))?;
            let pi = sb.instance.to_halo2_instance();
            let mut rdr = &proof[..];
            let mut tr = Blake2bRead::<_, vesta::Affine, Challenge255<_>>::init(&mut rdr);
            verify_proof(sp, svk, SingleVerifier::new(sp), &[&[&pi]], &mut tr).map_err(|e| anyhow::anyhow!("share reveal verify: {e:?}"))?;
            if !share_nulls.insert(sb.instance.share_nullifier.to_repr()) { bail!("share counted twice"); }
            let e = sums.entry(c.choice).or_insert((pallas::Point::identity(), pallas::Point::identity()));
            e.0 += pallas::Point::from(c1);
            e.1 += pallas::Point::from(c2);
            nreveal += 1;
        }
    }
    {
        // tamper: reveal alice's share claiming the OTHER choice -> commitment is not in the tree
        let c = &casts[0];
        let path = tree.path(c.vc_pos, 2).context("vc path")?;
        let auth: [pallas::Base; 24] = core::array::from_fn(|k| path.auth_path()[k].inner());
        let c1: pallas::Affine = Option::from(pallas::Affine::from_bytes(&c.enc[0].0)).context("c1")?;
        let c2: pallas::Affine = Option::from(pallas::Affine::from_bytes(&c.enc[0].1)).context("c2")?;
        let (c1c, c2c) = (c1.coordinates().unwrap(), c2.coordinates().unwrap());
        let other = if c.choice == 1 { 2 } else { 1 };
        let sb = build_share_reveal(auth, c.vc_pos as u32, c.share_comms, c.blinds[0], *c1c.x(), *c2c.x(), *c1c.y(), *c2c.y(), 0, pallas::Base::from(PROPOSAL), pallas::Base::from(other), round_id);
        let rej = sb.instance.vote_comm_tree_root != root2;
        println!("[CHECK] reveal with flipped choice => tree root matches: {}", if rej { "REJECTED" } else { "ACCEPTED (BUG)" });
        evs.push(Ev { kind: "check", who: "attack".into(), text: "A share is revealed claiming the other choice: its commitment is not in the vote tree, so it is rejected.".into(), ok: rej });
    }
    println!("[TALLY] {nreveal} share reveals proved and verified in {:?}", t.elapsed());
    evs.push(Ev { kind: "ok", who: "tally".into(), text: format!("{nreveal} share reveals (ZKP3) proved and verified; every share nullifier is unique."), ok: true });
    let g = pallas::Point::from(spend_auth_g_affine());
    let mut results = vec![];
    let mut threshold_ok = true;
    for (choice, (s1, s2)) in sums {
        let dec = |ids: &[u64]| -> pallas::Affine {
            let mut sk_s1 = pallas::Point::identity();
            for &j in ids { sk_s1 += (s1 * trustee_share[(j - 1) as usize]) * lagrange(ids, j); } // partial decryption of trustee j
            (s2 - sk_s1).to_affine()
        };
        let m = dec(&[1, 3, 5]);
        let m2 = dec(&[2, 4, 5]);
        let m_few = dec(&[1, 3]);
        if m != m2 { bail!("threshold subsets disagree"); }
        if choice == 1 { println!("[CHECK] trustees 1,3,5 and trustees 2,4,5 decrypt identically; only 2 trustees: {}", if m_few == m { "DECRYPTED (BUG)" } else { "cannot decrypt" }); threshold_ok = m_few != m; }
        let mut acc = pallas::Point::identity();
        let mut found = None;
        for tcount in 0..=1_000_000u64 { if acc.to_affine() == m { found = Some(tcount); break; } acc += g; }
        let n = found.context("tally too large")?;
        results.push((choice, n));
    }
    evs.push(Ev { kind: "check", who: "keys".into(), text: format!("Decryption by trustee subsets {{1,3,5}} and {{2,4,5}} gives the same tally; with only 2 of the {T_TR} required trustees nothing can be decrypted."), ok: threshold_ok });
    println!();
    println!("================  RESULT (ballots; 1 ballot = 0.125 TAZ)  ================");
    for (choice, n) in &results { println!("  {}: {n}", if *choice == 1 { "YES" } else if *choice == 2 { "NO " } else { "???" }); }
    let expect: u64 = casts.len() as u64;
    let _ = expect; let _ = &casts[0].vote_commitment;
    println!("  voters: {}", voters.iter().map(|v| format!("{}{}", v.name, if v.real { "(real)" } else { "(simulated)" })).collect::<Vec<_>>().join(", "));
    println!("  expected from plaintext: {:?}", { let mut m: std::collections::BTreeMap<u64, u64> = Default::default(); for v in &voters { *m.entry(v.choice).or_default() += v.total_zat / BALLOT; } m });
    if let Ok(path) = std::env::var("ZPV_REPORT") {
        let yes = results.iter().find(|r| r.0 == 1).map_or(0, |r| r.1);
        let no = results.iter().find(|r| r.0 == 2).map_or(0, |r| r.1);
        let mut exp: std::collections::BTreeMap<u64, u64> = Default::default();
        for v in &voters { *exp.entry(v.choice).or_default() += v.total_zat / BALLOT; }
        let evj: Vec<String> = evs.iter().map(|e| format!("{{\"kind\":{},\"who\":{},\"text\":{},\"ok\":{}}}", jstr(e.kind), jstr(&e.who), jstr(&e.text), e.ok)).collect();
        let json = format!("{{\"generatedBy\":\"valar-delegation tally\",\"network\":\"Zcash testnet\",\"snapshotHeight\":{height},\"ironwoodCommitments\":{ncmx},\"nullifiers\":{nnf},\"noteTreeRoot\":{},\"voteTreeRootRegistered\":{},\"voteTreeRootFinal\":{},\"electionAuthorityKey\":{},\"voters\":{},\"realVoters\":{},\"shareReveals\":{nreveal},\"yes\":{yes},\"no\":{no},\"matchesPlaintext\":{},\"events\":[{}]}}",
            jstr(&hx(&nc_root.to_repr())), jstr(&hx(&root1.to_repr())), jstr(&hx(&root2.to_repr())), jstr(&hx(&ea_pk.to_bytes())),
            voters.len(), voters.iter().filter(|v| v.real).count(), exp.get(&1).copied().unwrap_or(0) == yes && exp.get(&2).copied().unwrap_or(0) == no, evj.join(","));
        std::fs::write(&path, json)?;
        println!("report written to {path}");
    }
    Ok(())
}
