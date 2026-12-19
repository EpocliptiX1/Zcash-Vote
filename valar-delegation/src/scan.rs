//! Collects every Ironwood commitment (cmx) and nullifier from testnet blocks
//! [from, to] through lightwalletd, writing a compact binary file.
//! Usage: scan <from> <to> <out.bin> [lightwalletd-url]
use anyhow::{bail, Context, Result};
use std::io::Write;
use zcash_voting::backend::zcash_client_backend::proto::service::{BlockId, BlockRange};

#[tokio::main]
async fn main() -> Result<()> {
    let a: Vec<String> = std::env::args().collect();
    let from: u64 = a.get(1).context("from")?.parse()?;
    let to: u64 = a.get(2).context("to")?.parse()?;
    let out = a.get(3).context("out")?.clone();
    let url = a.get(4).cloned().unwrap_or("https://testnet.zec.rocks:443".into());

    let mut client = zcash_voting::lwd::open_channel(&url).await.map_err(|e| anyhow::anyhow!("{e}"))?;
    let mut cmx: Vec<[u8; 32]> = Vec::new();
    let mut nfs: Vec<[u8; 32]> = Vec::new();
    let mut from = from;
    let mut first = true;
    if let Ok(old) = std::fs::read(&out) {
        let rd8 = |o: usize| u64::from_le_bytes(old[o..o + 8].try_into().unwrap());
        let h = rd8(0);
        let n = rd8(8) as usize;
        for i in 0..n { cmx.push(old[16 + i * 32..48 + i * 32].try_into().unwrap()); }
        let o2 = 16 + n * 32;
        let m = rd8(o2) as usize;
        for i in 0..m { nfs.push(old[o2 + 8 + i * 32..o2 + 40 + i * 32].try_into().unwrap()); }
        println!("resuming after height {h} with {n} commitments");
        from = h + 1;
        first = false;
    }
    let mut chunk = 1000u64;
    let mut cur = from;
    let t0 = std::time::Instant::now();
    while cur <= to {
        let mut attempt = 0;
        let end;
        loop {
            let e_try = (cur + chunk - 1).min(to);
            attempt += 1;
            let range = BlockRange {
                start: Some(BlockId { height: cur, hash: vec![] }),
                end: Some(BlockId { height: e_try, hash: vec![] }),
                ..Default::default()
            };
            let (c0, n0) = (cmx.len(), nfs.len());
            let res: Result<()> = async {
                let mut stream = client.get_block_range(range).await?.into_inner();
                while let Some(block) = stream.message().await? {
                    for tx in &block.vtx {
                        for act in &tx.ironwood_actions {
                            cmx.push(act.cmx.clone().try_into().map_err(|_| anyhow::anyhow!("bad cmx len"))?);
                            nfs.push(act.nullifier.clone().try_into().map_err(|_| anyhow::anyhow!("bad nf len"))?);
                        }
                    }
                    let size = block.chain_metadata.as_ref().map_or(0, |m| m.ironwood_commitment_tree_size as usize);
                    if first {
                        // the tree must start empty at the first scanned block
                        first = false;
                        if std::env::var("PROBE").is_ok() { println!("PROBE height {} size {} counted {}", block.height, size, cmx.len()); std::process::exit(0); }
                        if size != cmx.len() {
                            bail!("tree not empty at start: size {} vs counted {}", size, cmx.len());
                        }
                    }
                    if size != 0 && size != cmx.len() {
                        bail!("height {}: tree size {} != counted {}", block.height, size, cmx.len());
                    }
                }
                Ok(())
            }
            .await;
            match res {
                Ok(()) => { end = e_try; chunk = (chunk * 2).min(1000); break }
                Err(e) if attempt < 80 => {
                    chunk = (chunk / 2).max(50);
                    eprintln!("retry chunk {cur}..{e_try}: {e:#}");
                    client = zcash_voting::lwd::open_channel(&url).await.map_err(|e| anyhow::anyhow!("{e}"))?;
                    cmx.truncate(c0);
                    nfs.truncate(n0);
                    tokio::time::sleep(std::time::Duration::from_secs(15)).await;
                }
                Err(e) => return Err(e),
            }
        }
        println!("{end}/{to}  cmx={} nf={}  {:?}", cmx.len(), nfs.len(), t0.elapsed());
        cur = end + 1;
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    }
    let mut f = std::io::BufWriter::new(std::fs::File::create(&out)?);
    f.write_all(&to.to_le_bytes())?;
    f.write_all(&(cmx.len() as u64).to_le_bytes())?;
    for c in &cmx { f.write_all(c)?; }
    f.write_all(&(nfs.len() as u64).to_le_bytes())?;
    for n in &nfs { f.write_all(n)?; }
    f.flush()?;
    println!("DONE height {to}: {} commitments, {} nullifiers -> {out}", cmx.len(), nfs.len());
    Ok(())
}
