export async function sha256Hex(data: Uint8Array): Promise<string> {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const hashBuffer = await crypto.subtle.digest('SHA-256', copy);
    const bytes = new Uint8Array(hashBuffer);
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}
