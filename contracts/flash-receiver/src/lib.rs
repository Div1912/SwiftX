#![no_std]
//! FlashReceiver: Blend V2 flash-loan callback that repays pool A. Phase 0 skeleton, no logic yet.
use soroban_sdk::{contract, contractimpl, Address, Env};

#[contract]
pub struct FlashReceiver;

#[contractimpl]
impl FlashReceiver {
    /// Router stores single-use ctx. Phase 1.
    pub fn prepare(_env: Env) {}

    /// Called by Blend pool B: exec_op(caller, token, amount, fee) (moderc3156 interface). Phase 1.
    pub fn exec_op(_env: Env, _caller: Address, _token: Address, _amount: i128, _fee: i128) {}
}
