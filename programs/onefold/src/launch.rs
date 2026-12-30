use anchor_lang::{prelude::*};
use anchor_spl::{associated_token::AssociatedToken, token::{self}};

use crate::{
    check::{self, Checked},
    error::Fault,
    meteora::{self, curve, WSOL},
    rules::*,
    state::*,
};

fn words_ok(name: &str, ticker: &str, uri: &str) -> Result<()> {
    let fits = |s: &str, max: u64| !s.is_empty() && s.len() as u64 <= max && !s.chars().any(char::is_control);
    require!(fits(name, NAME_MAX) && fits(ticker, TICKER_MAX) && fits(uri, URI_MAX), Fault::BadText);
    Ok(())
}

/// Writes the idea into the register. It works once per idea, unless the engine has signed that the old token is dead.
fn register(idea: &mut Account<Idea>, mint: Pubkey, replaces: Pubkey, now: i64) -> Result<()> {
    require_keys_eq!(idea.mint, replaces, Fault::IdeaTaken);
    idea.mint = mint;
    idea.at = now;
    Ok(())
}

#[derive(Accounts)]
#[instruction(name: String, ticker: String, uri: String, checked: Checked)]
pub struct Launch<'info> {
    #[account(mut)]
    pub lead: Signer<'info>,
    #[account(seeds = [b"settings"], bump = settings.bump)]
    pub settings: Box<Account<'info, Settings>>,
    #[account(init, payer = lead, space = 8 + Token::INIT_SPACE, seeds = [b"token", mint.key().as_ref()], bump)]
    pub token: Box<Account<'info, Token>>,
    #[account(init_if_needed, payer = lead, space = 8 + Idea::INIT_SPACE, seeds = [b"idea", checked.key.as_ref()], bump)]
    pub idea: Box<Account<'info, Idea>>,
    #[account(mut)]
    pub mint: Signer<'info>,
    /// CHECK: Must be the curve in the settings.
    #[account(address = settings.curve @ Fault::WrongAccount)]
    pub curve_config: UncheckedAccount<'info>,
    /// CHECK: Checked by the curve program.
    pub curve_authority: UncheckedAccount<'info>,
    #[account(address = WSOL)]
    pub wsol: Box<Account<'info, token::Mint>>,
    /// CHECK: Created and checked by the curve program.
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: Created and checked by the curve program.
    #[account(mut)]
    pub base_vault: UncheckedAccount<'info>,
    /// CHECK: Created and checked by the curve program.
    #[account(mut)]
    pub quote_vault: UncheckedAccount<'info>,
    /// CHECK: Created and checked by the metadata program.
    #[account(mut)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: Checked by the curve program.
    pub metadata_program: UncheckedAccount<'info>,
    /// Holds the fees of this token until the lead, the partners and the project take their parts.
    #[account(init, payer = lead, associated_token::mint = wsol, associated_token::authority = token)]
    pub vault: Box<Account<'info, token::TokenAccount>>,
    pub token_program: Program<'info, token::Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
    /// CHECK: Checked by the curve program.
    pub curve_events: UncheckedAccount<'info>,
    /// CHECK: The curve program itself.
    #[account(address = curve::ID)]
    pub curve_program: UncheckedAccount<'info>,
    /// CHECK: The list of instructions in this transaction.
    #[account(address = crate::check::INSTRUCTIONS)]
    pub instructions: UncheckedAccount<'info>,
}

pub fn launch(ctx: Context<Launch>, name: String, ticker: String, uri: String, checked: Checked) -> Result<()> {
    words_ok(&name, &ticker, &uri)?;
    let a = ctx.accounts;
    let (mint, lead, now) = (a.mint.key(), a.lead.key(), Clock::get()?.unix_timestamp);
    let message = check::name_message(b"launch", &lead, &mint, 0, &checked, &check::text(&name, &ticker, &uri));
    check::signed(&a.instructions, checked.at, &a.settings.checker, &message, checked.expires)?;
    register(&mut a.idea, mint, checked.replaces.unwrap_or_default(), now)?;

    a.token.set_inner(Token {
        mint,
        lead,
        last_seen: now,
        launched_at: now,
        named_at: now,
        past: 0,
        applications: 0,
        lead_due: 0,
        lead_total: 0,
        partners_due: 0,
        similar: checked.similar.unwrap_or_default(),
        key: checked.key,
        bump: ctx.bumps.token,
        name: name.clone(),
        ticker: ticker.clone(),
        uri: uri.clone(),
    });

    let mut data = curve::CREATE.to_vec();
    (name, ticker, uri).serialize(&mut data)?;
    meteora::call(
        curve::ID,
        data,
        &[
            (a.curve_config.to_account_info(), false, false),
            (a.curve_authority.to_account_info(), false, false),
            (a.token.to_account_info(), false, true),
            (a.mint.to_account_info(), true, true),
            (a.wsol.to_account_info(), false, false),
            (a.pool.to_account_info(), true, false),
            (a.base_vault.to_account_info(), true, false),
            (a.quote_vault.to_account_info(), true, false),
            (a.metadata.to_account_info(), true, false),
            (a.metadata_program.to_account_info(), false, false),
            (a.lead.to_account_info(), true, true),
            (a.token_program.to_account_info(), false, false),
            (a.token_program.to_account_info(), false, false),
            (a.system_program.to_account_info(), false, false),
            (a.curve_events.to_account_info(), false, false),
            (a.curve_program.to_account_info(), false, false),
        ],
        &[&[b"token", mint.as_ref(), &[ctx.bumps.token]]],
    )?;
    emit!(Launched { mint, lead, similar: checked.similar.unwrap_or_default() });
    Ok(())
}

#[derive(Accounts)]
#[instruction(name: String, ticker: String, uri: String, checked: Checked)]
pub struct Rename<'info> {
    #[account(mut)]
    pub lead: Signer<'info>,
    #[account(seeds = [b"settings"], bump = settings.bump)]
    pub settings: Box<Account<'info, Settings>>,
    #[account(mut, seeds = [b"token", token.mint.as_ref()], bump = token.bump, has_one = lead @ Fault::NotLead)]
    pub token: Box<Account<'info, Token>>,
    #[account(init_if_needed, payer = lead, space = 8 + Idea::INIT_SPACE, seeds = [b"idea", checked.key.as_ref()], bump)]
    pub idea: Box<Account<'info, Idea>>,
    #[account(init, payer = lead, space = 8 + PastName::INIT_SPACE, seeds = [b"past", token.mint.as_ref(), &token.past.to_le_bytes()], bump)]
    pub past: Box<Account<'info, PastName>>,
    /// CHECK: Checked by the metadata program against the mint inside it.
    #[account(mut, seeds = [b"metadata", METADATA.as_ref(), token.mint.as_ref()], bump, seeds::program = METADATA)]
    pub metadata: UncheckedAccount<'info>,
    /// CHECK: The metadata program itself.
    #[account(address = METADATA)]
    pub metadata_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
    /// CHECK: The list of instructions in this transaction.
    #[account(address = crate::check::INSTRUCTIONS)]
    pub instructions: UncheckedAccount<'info>,
}

pub const METADATA: Pubkey = pubkey!("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");

/// A new name, ticker, picture or set of links. The old one is written down for good.
pub fn rename(ctx: Context<Rename>, name: String, ticker: String, uri: String, checked: Checked) -> Result<()> {
    words_ok(&name, &ticker, &uri)?;
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    let t = &mut a.token;
    let mint = t.mint;
    let message = check::name_message(b"rename", &a.lead.key(), &mint, t.past, &checked, &check::text(&name, &ticker, &uri));
    check::signed(&a.instructions, checked.at, &a.settings.checker, &message, checked.expires)?;
    // The same idea with a new picture or new links stays in its own entry.
    if a.idea.mint != mint {
        register(&mut a.idea, mint, checked.replaces.unwrap_or_default(), now)?;
    }
    a.past.set_inner(PastName {
        mint,
        number: t.past,
        from: t.named_at,
        until: now,
        lead: t.lead,
        name: t.name.clone(),
        ticker: t.ticker.clone(),
        uri: t.uri.clone(),
    });
    emit!(Renamed { mint, number: t.past });
    t.past = t.past.checked_add(1).ok_or(Fault::TooLarge)?;
    t.named_at = now;
    t.last_seen = now;
    t.key = checked.key;
    t.similar = checked.similar.unwrap_or_default();
    t.name = name.clone();
    t.ticker = ticker.clone();
    t.uri = uri.clone();

    // UpdateMetadataAccountV2: Some(data without creators, collection or uses), no new authority, nothing else
    let mut data = vec![15u8, 1];
    (name, ticker, uri).serialize(&mut data)?;
    data.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0]);
    meteora::call(
        METADATA,
        data,
        &[(a.metadata.to_account_info(), true, false), (t.to_account_info(), false, true)],
        &[&[b"token", mint.as_ref(), &[t.bump]]],
    )
}
