#![no_std]
//! SwitchNames: universal IDs ("name@switch") for Stellar addresses, G accounts and C smart wallets alike.
//! Only the owner can claim for their address. A claimed name is permanent: it is never released, transferred or
//! re-pointed, so an ID someone saved can never start paying a different person. No admin, no upgrade.
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, String, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum NameError {
    BadName = 1,
    BadLabel = 2,
    NameTaken = 3,
    AlreadyNamed = 4,
}

#[contracttype]
enum Key {
    Count,
    At(u32),
    Name(String),
    Owner(Address),
}

#[contracttype]
#[derive(Clone)]
pub struct Record {
    pub name: String,
    pub owner: Address,
    pub label: String,
}

const MIN_NAME: usize = 3;
const MAX_NAME: usize = 20;
const MAX_LABEL: u32 = 40;
const MAX_PAGE: u32 = 25;

/// 3 to 20 of a-z 0-9 . _ starting with a letter: no look-alike capitals or unicode.
fn valid(name: &String) -> bool {
    let len = name.len() as usize;
    if !(MIN_NAME..=MAX_NAME).contains(&len) {
        return false;
    }
    let mut b = [0u8; MAX_NAME];
    name.copy_into_slice(&mut b[..len]);
    b[0].is_ascii_lowercase() && b[..len].iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'.' || *c == b'_')
}

fn keep(e: &Env, k: &Key) {
    let ttl = e.storage().max_ttl();
    e.storage().persistent().extend_ttl(k, ttl, ttl);
}

#[contract]
pub struct SwitchNames;

#[contractimpl]
impl SwitchNames {
    /// Bind `name` to `owner`, once. `label` is the public display name people search by.
    pub fn claim(e: Env, owner: Address, name: String, label: String) {
        owner.require_auth();
        if !valid(&name) {
            panic_with_error!(&e, NameError::BadName);
        }
        if label.len() == 0 || label.len() > MAX_LABEL {
            panic_with_error!(&e, NameError::BadLabel);
        }
        let (by_name, by_owner) = (Key::Name(name.clone()), Key::Owner(owner.clone()));
        let store = e.storage().persistent();
        if store.has(&by_name) {
            panic_with_error!(&e, NameError::NameTaken);
        }
        if store.has(&by_owner) {
            panic_with_error!(&e, NameError::AlreadyNamed);
        }
        let n: u32 = e.storage().instance().get(&Key::Count).unwrap_or(0);
        store.set(&by_name, &Record { name: name.clone(), owner, label });
        store.set(&by_owner, &name);
        store.set(&Key::At(n), &name);
        e.storage().instance().set(&Key::Count, &(n + 1));
        for k in [by_name, by_owner, Key::At(n)] {
            keep(&e, &k);
        }
        let ttl = e.storage().max_ttl();
        e.storage().instance().extend_ttl(ttl, ttl);
    }

    pub fn resolve(e: Env, name: String) -> Option<Record> {
        e.storage().persistent().get(&Key::Name(name))
    }

    pub fn name_of(e: Env, owner: Address) -> Option<Record> {
        let name: String = e.storage().persistent().get(&Key::Owner(owner))?;
        Self::resolve(e, name)
    }

    pub fn count(e: Env) -> u32 {
        e.storage().instance().get(&Key::Count).unwrap_or(0)
    }

    /// Names in claim order, at most 25 per call, for search.
    pub fn list(e: Env, from: u32, limit: u32) -> Vec<Record> {
        let mut out = Vec::new(&e);
        let end = from.saturating_add(limit.min(MAX_PAGE)).min(Self::count(e.clone()));
        for i in from..end {
            let name: Option<String> = e.storage().persistent().get(&Key::At(i));
            if let Some(r) = name.and_then(|n| Self::resolve(e.clone(), n)) {
                out.push_back(r);
            }
        }
        out
    }
}
