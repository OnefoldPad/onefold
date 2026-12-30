//! Everything Onefold needs from Meteora's two programs: the curve a token starts on and the full pool it moves to.
//! Accounts are read by their fixed positions, after their owner and type have been checked.
use anchor_lang::{
    prelude::*,
    solana_program::{instruction::Instruction, program::invoke_signed},
};

use crate::error::Fault;

pub mod curve {
    use super::*;
    pub const ID: Pubkey = pubkey!("dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN");
    pub const CREATE: [u8; 8] = [140, 85, 215, 176, 102, 54, 104, 79];
    pub const LEAD_FEE: [u8; 8] = [82, 220, 250, 189, 3, 85, 107, 45];
    pub const PROJECT_FEE: [u8; 8] = [8, 236, 89, 49, 152, 125, 177, 81];
    pub const LEAD_SURPLUS: [u8; 8] = [165, 3, 137, 7, 28, 134, 76, 80];
    pub const PROJECT_SURPLUS: [u8; 8] = [168, 173, 72, 100, 201, 98, 38, 92];
    const POOL: [u8; 8] = [213, 224, 5, 209, 98, 69, 119, 92];

    pub struct Pool {
        pub creator: Pubkey,
        pub mint: Pubkey,
        pub base_vault: Pubkey,
        pub project_fee: u64,
        pub lead_fee: u64,
        pub all_fees: u64,
        pub progress: u8,
        pub lead_surplus_taken: bool,
    }

    pub fn read(account: &AccountInfo) -> Result<Pool> {
        let data = checked(account, &ID, &POOL, 424)?;
        Ok(Pool {
            creator: key(&data, 104),
            mint: key(&data, 136),
            base_vault: key(&data, 168),
            project_fee: num(&data, 272),
            lead_fee: num(&data, 360),
            all_fees: num(&data, 320).checked_add(num(&data, 336)).ok_or(Fault::TooLarge)?,
            progress: data[308],
            lead_surplus_taken: data[310] != 0,
        })
    }
}

pub mod full {
    use super::*;
    pub const ID: Pubkey = pubkey!("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");
    pub const TAKE_FEE: [u8; 8] = [180, 38, 154, 17, 133, 33, 162, 211];
    const POOL: [u8; 8] = [241, 154, 109, 4, 17, 177, 109, 188];
    const POSITION: [u8; 8] = [170, 188, 143, 228, 122, 64, 247, 208];

    /// Only the curve program can open a pool with these settings. So the address that follows from them and the
    /// mint is the one real full pool of a token, and nobody can put a pool of their own in its place.
    const CONFIG: Pubkey = pubkey!("A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck");

    fn address(mint: &Pubkey) -> Pubkey {
        let (big, small) = if *mint > WSOL { (mint, &WSOL) } else { (&WSOL, mint) };
        Pubkey::find_program_address(&[b"pool", CONFIG.as_ref(), big.as_ref(), small.as_ref()], &ID).0
    }

    pub struct Pool {
        pub vault_a: Pubkey,
        pub all_fees: u64,
        /// Fee per unit of liquidity in the second token, 256 bits, lowest half first.
        pub per_unit: (u128, u128),
        pub locked: u128,
    }

    pub fn find(account: &AccountInfo, mint: &Pubkey) -> Result<Pool> {
        require_keys_eq!(*account.key, address(mint), Fault::WrongAccount);
        read(account)
    }

    /// Only for an account that `find` has accepted in the same instruction.
    pub fn read(account: &AccountInfo) -> Result<Pool> {
        let data = checked(account, &ID, &POOL, 1112)?;
        let lp = u64::try_from(wide(&data, 584)).map_err(|_| Fault::TooLarge)?;
        Ok(Pool {
            vault_a: key(&data, 232),
            all_fees: lp.checked_add(num(&data, 608)).ok_or(Fault::TooLarge)?,
            per_unit: (wide(&data, 520), wide(&data, 536)),
            locked: wide(&data, 552),
        })
    }

    pub struct Position {
        pub pool: Pubkey,
        pub nft: Pubkey,
        pub seen: (u128, u128),
        pub waiting: u64,
        pub liquidity: u128,
        pub locked: u128,
    }

    pub fn position(account: &AccountInfo) -> Result<Position> {
        let data = checked(account, &ID, &POSITION, 408)?;
        let locked = wide(&data, 184);
        Ok(Position {
            pool: key(&data, 8),
            nft: key(&data, 40),
            seen: (wide(&data, 104), wide(&data, 120)),
            waiting: num(&data, 144),
            liquidity: wide(&data, 152)
                .checked_add(wide(&data, 168))
                .and_then(|v| v.checked_add(locked))
                .ok_or(Fault::TooLarge)?,
            locked,
        })
    }

    /// What a position earned while the fee per unit went from one value to another, rounded down.
    pub fn earned(from: (u128, u128), to: (u128, u128), liquidity: u128) -> Option<u64> {
        let (low, borrow) = to.0.overflowing_sub(from.0);
        let high = to.1.wrapping_sub(from.1).wrapping_sub(borrow as u128);
        if high != 0 {
            return None;
        }
        u64::try_from(high_half(low, liquidity)).ok()
    }

    /// The upper 128 bits of a 256 bit product.
    pub fn high_half(a: u128, b: u128) -> u128 {
        let mask = u64::MAX as u128;
        let (a1, a0, b1, b0) = (a >> 64, a & mask, b >> 64, b & mask);
        let low = a0 * b0;
        let mid = a1 * b0 + (low >> 64);
        let mid2 = a0 * b1 + (mid & mask);
        a1 * b1 + (mid >> 64) + (mid2 >> 64)
    }
}

/// Both programs understand the same swap message.
pub const SWAP: [u8; 8] = [65, 75, 63, 76, 235, 91, 91, 136];
pub const WSOL: Pubkey = pubkey!("So11111111111111111111111111111111111111112");

pub fn swap_data(amount: u64, limit: u64, mode: u8) -> Vec<u8> {
    let mut data = SWAP.to_vec();
    data.extend_from_slice(&amount.to_le_bytes());
    data.extend_from_slice(&limit.to_le_bytes());
    data.push(mode);
    data
}

/// Calls a Meteora instruction. `accounts` are in the order of its interface: (account, writable, signer).
pub fn call(program: Pubkey, data: Vec<u8>, accounts: &[(AccountInfo, bool, bool)], seeds: &[&[&[u8]]]) -> Result<()> {
    let metas = accounts
        .iter()
        .map(|(a, writable, signer)| AccountMeta { pubkey: *a.key, is_signer: *signer, is_writable: *writable })
        .collect();
    let infos: Vec<AccountInfo> = accounts.iter().map(|(a, _, _)| a.clone()).collect();
    invoke_signed(&Instruction { program_id: program, accounts: metas, data }, &infos, seeds)?;
    Ok(())
}

fn checked<'a>(account: &'a AccountInfo<'_>, owner: &Pubkey, kind: &[u8; 8], size: usize) -> Result<std::cell::Ref<'a, [u8]>> {
    require_keys_eq!(*account.owner, *owner, Fault::WrongAccount);
    let data = std::cell::Ref::map(account.try_borrow_data()?, |d| &**d);
    require!(data.len() >= size && data[..8] == kind[..], Fault::WrongAccount);
    Ok(data)
}

fn key(data: &[u8], at: usize) -> Pubkey {
    Pubkey::new_from_array(data[at..at + 32].try_into().unwrap())
}
fn num(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}
fn wide(data: &[u8], at: usize) -> u128 {
    u128::from_le_bytes(data[at..at + 16].try_into().unwrap())
}

#[cfg(test)]
mod tests {
    use super::full::*;

    #[test]
    fn high_half_is_right() {
        assert_eq!(high_half(u128::MAX, u128::MAX), u128::MAX - 1);
        assert_eq!(high_half(1 << 127, 2), 1);
        assert_eq!(high_half(1 << 100, 1 << 27), 0);
        assert_eq!(high_half(1 << 100, 1 << 28), 1);
        assert_eq!(high_half((1 << 64) + 1, (1 << 64) - 1), 0);
        assert_eq!(high_half(u128::MAX, 1), 0);
        assert_eq!(high_half(0xffff_ffff_ffff_ffff_0000_0000_0000_0001, 0x1_0000_0000_0000_0000), 0xffff_ffff_ffff_ffff);
    }
}
