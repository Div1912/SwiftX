// The EVM side of the bridge: the browser's wallet (EIP-1193, for example MetaMask) on a CCTP testnet, through viem.
import { createPublicClient, createWalletClient, custom, http, parseAbi, type Chain, type EIP1193Provider } from "viem";
import { arbitrumSepolia, baseSepolia, sepolia } from "viem/chains";
import deploy from "../../cli/testnet.json";

export type EvmKey = "base" | "arbitrum" | "ethereum";
export const EVM_CHAINS = deploy.cctp.evm.chains as { key: EvmKey; name: string; domain: number; chainId: number; usdc: `0x${string}`; explorer: string }[];
export const evmChain = (key: EvmKey) => EVM_CHAINS.find((c) => c.key === key)!;
const VIEM: Record<EvmKey, Chain> = { base: baseSepolia, arbitrum: arbitrumSepolia, ethereum: sepolia };

const tokenMessenger = deploy.cctp.evm.tokenMessenger as `0x${string}`, messageTransmitter = deploy.cctp.evm.messageTransmitter as `0x${string}`;
export const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);
export const MESSENGER = parseAbi(["function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)"]);
export const TRANSMITTER = parseAbi(["function receiveMessage(bytes message, bytes attestation) returns (bool)", "function usedNonces(bytes32) view returns (uint256)"]);

const provider = () => {
  const p = (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
  if (!p) throw new Error("No EVM wallet found in this browser. Install or enable MetaMask (or Rabby, Coinbase Wallet) and try again.");
  return p;
};
export const publicClient = (key: EvmKey) => createPublicClient({ chain: VIEM[key], transport: http() });

/** Connect the wallet and move it to the chosen testnet. */
export async function connectEvm(key: EvmKey) {
  const p = provider(), chain = VIEM[key];
  const [account] = (await p.request({ method: "eth_requestAccounts" })) as `0x${string}`[];
  if (!account) throw new Error("The EVM wallet did not share an account.");
  const wallet = createWalletClient({ account, chain, transport: custom(p) });
  try { await wallet.switchChain({ id: chain.id }); }
  catch { await wallet.addChain({ chain }); await wallet.switchChain({ id: chain.id }); }
  return { account, wallet };
}

const confirmed = async (key: EvmKey, hash: `0x${string}`) => {
  const r = await publicClient(key).waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (r.status !== "success") throw new Error("The EVM transaction failed. No USDC left your wallet in it.");
  return hash;
};

export interface EvmBurn { amount: bigint; mintRecipient: `0x${string}`; destinationCaller: `0x${string}`; maxFee: bigint; finality: number; hookData: `0x${string}`; destinationDomain: number }
/** Approve exactly the amount if needed, then burn it with the hook that names the Stellar recipient. */
export async function burnOnEvm(key: EvmKey, b: EvmBurn, onStep: (s: string) => void): Promise<`0x${string}`> {
  const { account, wallet } = await connectEvm(key), pub = publicClient(key), usdc = evmChain(key).usdc;
  if ((await pub.readContract({ address: usdc, abi: ERC20, functionName: "balanceOf", args: [account] })) < b.amount) throw new Error(`This EVM account does not hold that much USDC on ${evmChain(key).name}.`);
  if ((await pub.readContract({ address: usdc, abi: ERC20, functionName: "allowance", args: [account, tokenMessenger] })) < b.amount) {
    onStep("Approve the USDC in your EVM wallet…");
    await confirmed(key, await wallet.writeContract({ address: usdc, abi: ERC20, functionName: "approve", args: [tokenMessenger, b.amount] }));
  }
  onStep("Confirm the burn in your EVM wallet…");
  return confirmed(key, await wallet.writeContract({ address: tokenMessenger, abi: MESSENGER, functionName: "depositForBurnWithHook", args: [b.amount, b.destinationDomain, b.mintRecipient, usdc, b.destinationCaller, b.maxFee, b.finality, b.hookData] }));
}
/** Has this message already been minted on the EVM side? */
export const mintedOnEvm = async (key: EvmKey, nonce: `0x${string}`) => (await publicClient(key).readContract({ address: messageTransmitter, abi: TRANSMITTER, functionName: "usedNonces", args: [nonce] })) > 0n;
/** Mint on the EVM side by handing Circle's message and signatures to the MessageTransmitter. */
export async function claimOnEvm(key: EvmKey, message: `0x${string}`, attestation: `0x${string}`): Promise<`0x${string}`> {
  const { wallet } = await connectEvm(key);
  return confirmed(key, await wallet.writeContract({ address: messageTransmitter, abi: TRANSMITTER, functionName: "receiveMessage", args: [message, attestation] }));
}
