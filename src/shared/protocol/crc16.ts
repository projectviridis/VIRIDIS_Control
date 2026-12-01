/**
 * CRC16-CCITT (CRC-16/CCITT-FALSE): init 0xFFFF, poly 0x1021, bez reflexe, bez XOR na konci.
 * Shodné s `calculateCRC16` ve firmwarech ponorka_4x_v2.ino a ponorla_v6.ino.
 */
export function crc16(data: Uint8Array, length: number = data.length): number {
  let crc = 0xffff;
  for (let i = 0; i < length; i++) {
    crc ^= data[i] << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}
