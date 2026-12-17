#![no_std]
//! FlashReceiver: Blend V2 flash-loan callback. Repays borrower's debt on A, withdraws W to borrower.
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractimpl, contracttype, panic_with_error, vec, Address, Env,
    IntoVal, Symbol,
};

/// Pinned Blend V2 pool interface (release v2.0.0, same code as ref commit 0bf9b74).
pub mod blend_pool {
    soroban_sdk::contractimport!(
        file = "../blend-wasm/pool_v2.0.0.wasm",
        sha256 = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e"
    );
}

/// Single-use context written by the router right before B.flash_loan.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FlashCtx {
    pub borrower: Address,
    pub debt_asset: Address,
    pub coll_asset: Address,
    pub repay: i128,
    pub withdraw: i128,
}

#[contracttype]
enum Key {
    Router,
    PoolA,
    PoolB,
    Ctx,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RecvError {
    NoCtx = 1,
    BadCallback = 2,
}

#[contract]
pub struct FlashReceiver;

#[contractimpl]
impl FlashReceiver {
    pub fn __constructor(env: Env, router: Address, pool_a: Address, pool_b: Address) {
        let s = env.storage().instance();
        s.set(&Key::Router, &router);
        s.set(&Key::PoolA, &pool_a);
        s.set(&Key::PoolB, &pool_b);
    }

    /// Only the router may store a context.
    pub fn prepare(env: Env, ctx: FlashCtx) {
        let router: Address = env.storage().instance().get(&Key::Router).unwrap();
        router.require_auth();
        env.storage().temporary().set(&Key::Ctx, &ctx);
    }

    /// Called by B (moderc3156). Identity = pool_b.require_auth() (B is direct invoker), not `caller`.
    pub fn exec_op(env: Env, caller: Address, token: Address, amount: i128, fee: i128) {
        let s = env.storage().instance();
        let pool_b: Address = s.get(&Key::PoolB).unwrap();
        pool_b.require_auth();
        let ctx: FlashCtx = env
            .storage()
            .temporary()
            .get(&Key::Ctx)
            .unwrap_or_else(|| panic_with_error!(&env, RecvError::NoCtx));
        env.storage().temporary().remove(&Key::Ctx); // consume before any external call
        if caller != ctx.borrower || token != ctx.debt_asset || amount != ctx.repay || fee != 0 {
            panic_with_error!(&env, RecvError::BadCallback);
        }
        let pool_a: Address = s.get(&Key::PoolA).unwrap();
        let me = env.current_contract_address();
        // A pulls the repayment with token.transfer(me -> A, R): pre-authorize exactly that call.
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: token.clone(),
                    fn_name: Symbol::new(&env, "transfer"),
                    args: (me.clone(), pool_a.clone(), amount).into_val(&env),
                },
                sub_invocations: vec![&env],
            }),
        ]);
        let requests = vec![
            &env,
            blend_pool::Request { address: token, amount, request_type: 5 }, // Repay R
            blend_pool::Request { address: ctx.coll_asset, amount: ctx.withdraw, request_type: 3 }, // WithdrawCollateral W
        ];
        // Over-repay refund and withdrawn collateral go to the borrower (`to`).
        blend_pool::Client::new(&env, &pool_a).submit(&ctx.borrower, &me, &ctx.borrower, &requests);
    }
}
