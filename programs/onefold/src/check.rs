//! Reads a result that the Onefold engine signed. The signature itself is verified by Solana's own
//! Ed25519 program in the same transaction; here we make sure that it covers exactly our message.
use anchor_lang::prelude::*;
use solana_instructions_sysvar::load_instruction_at_checked;
use solana_sha256_hasher::hashv;

use crate::error::Fault;

pub const ED25519: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");
pub const INSTRUCTIONS: Pubkey = pubkey!("Sysvar1nstructions1111111111111111111111111");

/// What the engine says about a new name.
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Checked {
    /// Half of the hash of the normalised name and ticker.
    pub key: [u8; 16],
    /// The token that looked similar, when this is a launch after an appeal.
    pub similar: Option<Pubkey>,
    /// The dead token that holds this idea until now.
    pub replaces: Option<Pubkey>,
    pub expires: i64,
    /// Position of the signature in the transaction.
    pub at: u8,
}

pub fn text(name: &str, ticker: &str, uri: &str) -> [u8; 32] {
    let len = |s: &str| (s.len() as u16).to_le_bytes();
    hashv(&[&len(name), name.as_bytes(), &len(ticker), ticker.as_bytes(), &len(uri), uri.as_bytes()]).to_bytes()
}

/// `kind` keeps results apart, so that one made for a launch can never be used for something else.
pub fn name_message(kind: &[u8], wallet: &Pubkey, mint: &Pubkey, number: u32, c: &Checked, words: &[u8; 32]) -> [u8; 32] {
    hashv(&[
        b"onefold", kind, crate::ID.as_ref(), wallet.as_ref(), mint.as_ref(), &number.to_le_bytes(),
        &c.key, c.similar.unwrap_or_default().as_ref(), c.replaces.unwrap_or_default().as_ref(), &c.expires.to_le_bytes(), words,
    ])
    .to_bytes()
}

pub fn group_message(starter: &Pubkey, copy: &Pubkey, first: &Pubkey, floor: u64, cap: u64, expires: i64) -> [u8; 32] {
    hashv(&[
        b"onefold", b"pair", crate::ID.as_ref(), starter.as_ref(), copy.as_ref(), first.as_ref(),
        &floor.to_le_bytes(), &cap.to_le_bytes(), &expires.to_le_bytes(),
    ])
    .to_bytes()
}

pub fn price_message(group: &Pubkey, joined: u64, least: u64, expires: i64) -> [u8; 32] {
    hashv(&[
        b"onefold", b"price", crate::ID.as_ref(), group.as_ref(), &joined.to_le_bytes(), &least.to_le_bytes(), &expires.to_le_bytes(),
    ])
    .to_bytes()
}

/// Fails unless instruction number `at` is one signature by `signer` over exactly `message`, with everything inside itself.
pub fn signed(sysvar: &AccountInfo, at: u8, signer: &Pubkey, message: &[u8; 32], expires: i64) -> Result<()> {
    require!(Clock::get()?.unix_timestamp <= expires, Fault::OldCheck);
    let ix = load_instruction_at_checked(at as usize, sysvar).map_err(|_| Fault::NoCheck)?;
    let d = &ix.data;
    require!(ix.program_id == ED25519 && d.len() == 144, Fault::NoCheck);
    // one signature, then: signature at 48, key at 16, message at 112 with 32 bytes, all in this instruction
    let layout: [u8; 16] = [1, 0, 48, 0, 0xff, 0xff, 16, 0, 0xff, 0xff, 112, 0, 32, 0, 0xff, 0xff];
    require!(d[..16] == layout && d[16..48] == signer.to_bytes() && d[112..144] == message[..], Fault::NoCheck);
    Ok(())
}
