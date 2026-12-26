//What the disc's banner needs of a PNG

const signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

//The picture's size, from the header chunk every PNG starts with. Undefined for a file that isn't one
export function pngSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined
{
    if (24 > bytes.length || !signature.every((byte, index) => byte === bytes[index]) || "IHDR" !== String.fromCharCode(...bytes.subarray(12, 16)))
        return undefined;

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
}
