// Portable individual wallet entry point. Loading it does not load the HPKE
// recovery or shared-wallet modules, which have separate Web Crypto requirements.
export { HDKeyring } from './signer/keyring';
export { generateMnemonic, normalizeMnemonic, pickVerificationIndexes, validateMnemonic } from './mnemonic';
export { decryptVault, encryptVault, isEncryptedVault, checkPasswordStrength } from './vault';
export { publicKeyToEvmAddress } from './derivation';
export { hexToBytes } from './encoding';
export type { EncryptedVault } from './vault';
