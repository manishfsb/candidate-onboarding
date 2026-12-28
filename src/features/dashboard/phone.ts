/** The address behind a Call button. An extension is left out, because dialing it as part of the number would fail. */
export const callLink = (phone: string) => `tel:${phone.replace(/\s*(x|ext).*$/i, "").replace(/[^\d+]/g, "")}`;
