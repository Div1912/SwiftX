// Shared by the browser and /api/data: what the wallet signs, and which settings exist.
export const DATA_KEY = /^(policy|vaults|card|lines:C[A-Z2-7]{55})$/;
export const signInMessage = (wallet: string, until: number) => `SWITCH: open my saved data\nwallet: ${wallet}\nvalid until: ${until}`;
/** A different message: its signature becomes the card encryption key and is never sent to the server. */
export const cardKeyMessage = (wallet: string) => `SWITCH: encrypt my private card file\nwallet: ${wallet}`;
