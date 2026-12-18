import {
  ChecksumAlgorithm,
  ChecksumBlockResult,
  XdfChecksumRegion,
} from '../types/ecu';

export interface DetectedHondaChecksumLayout {
  region: XdfChecksumRegion;
  flashStartOffset: number;
  label: string;
}

export function readUintFromBuffer(
  bytes: Uint8Array,
  address: number,
  bits: 8 | 16 | 32,
  lsbFirst: boolean
): number {
  if (address < 0 || address + bits / 8 > bytes.length) return 0;
  if (bits === 8) {
    return bytes[address];
  }
  if (bits === 16) {
    const b0 = bytes[address];
    const b1 = bytes[address + 1];
    return lsbFirst ? (b1 << 8) | b0 : (b0 << 8) | b1;
  }
  const b0 = bytes[address];
  const b1 = bytes[address + 1];
  const b2 = bytes[address + 2];
  const b3 = bytes[address + 3];
  if (lsbFirst) {
    return ((b3 << 24) | (b2 << 16) | (b1 << 8) | b0) >>> 0;
  }
  return ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
}

export function writeUintToBuffer(
  bytes: Uint8Array,
  address: number,
  value: number,
  bits: 8 | 16 | 32,
  lsbFirst: boolean
): void {
  if (address < 0 || address + bits / 8 > bytes.length) return;
  if (bits === 8) {
    bytes[address] = value & 0xff;
    return;
  }
  if (bits === 16) {
    const v = value & 0xffff;
    if (lsbFirst) {
      bytes[address] = v & 0xff;
      bytes[address + 1] = (v >> 8) & 0xff;
    } else {
      bytes[address] = (v >> 8) & 0xff;
      bytes[address + 1] = v & 0xff;
    }
    return;
  }
  const v = value >>> 0;
  if (lsbFirst) {
    bytes[address] = v & 0xff;
    bytes[address + 1] = (v >> 8) & 0xff;
    bytes[address + 2] = (v >> 16) & 0xff;
    bytes[address + 3] = (v >> 24) & 0xff;
  } else {
    bytes[address] = (v >> 24) & 0xff;
    bytes[address + 1] = (v >> 16) & 0xff;
    bytes[address + 2] = (v >> 8) & 0xff;
    bytes[address + 3] = v & 0xff;
  }
}

export function getChecksumBitWidth(algo: ChecksumAlgorithm): 8 | 16 | 32 {
  if (algo === 'honda-sh705x-32bit' || algo === 'shindengen-acg-native') return 32;
  if (algo === 'keihin-8bit-twos') return 8;
  return 16;
}

export function isShindengenAcgRom(bytes: Uint8Array): boolean {
  const len = bytes.length;
  return (
    len >= 65536 &&
    bytes[len - 4] === 0x5a &&
    bytes[len - 3] === 0x5a &&
    bytes[len - 2] === 0x5a &&
    bytes[len - 1] === 0x5a
  );
}

function is8BitSumZero(bytes: Uint8Array, start: number, end: number): boolean {
  if (bytes.length === 0 || start < 0 || end < start || end >= bytes.length) return false;
  let sum = 0;
  for (let i = start; i <= end; i++) {
    sum = (sum + bytes[i]) & 0xff;
  }
  return sum === 0;
}

/**
 * Auto-detect Honda PGM-FI ROM Checksum layout & K-Line Flash Start Offset
 * aligned with GitHub HondaECU / MCU-Innovations/eculib & moto-ecu-checksum specs:
 * - 48 KB (49,152 B)       : Start 0x4000, Checksum @ 0x0000 (8-bit Two's Complement)
 * - 56 KB (57,344 B)       : Start 0x0000, Checksum @ 0xDFEF (8-bit Two's Complement)
 * - 64 KB (65,536 B)       : Start 0x8000, Checksum @ 0x0000 (8-bit Two's Complement, sum(0x0000..0xFFFF)==0)
 * - 92/96 KB (94208/98304) : Start 0x8000, Checksum @ 0x0000 (8-bit Two's Complement)
 * - 256 KB (262,144 B)     : Start 0x0000, Checksum @ 0x3FFF8 (8-bit Keihin) or 0x3FFFC (SH705x) or 5A5A5A5A (Shindengen ACG)
 * - 384 KB (393,216 B)     : Start 0x0000, 5A5A5A5A Shindengen ACG (PCX 150/160, Click 125)
 * - 512 KB (524,288 B)     : Start 0x0000, Checksum @ 0x7FFF8 (8-bit)
 * - 768 KB (786,432 B)     : Start 0x0000, Range 0x10000..0xBFFFF, Checksum @ 0xBFFF8 (8-bit)
 * - 1024 KB (1,048,576 B)  : Start 0x0000, Checksum @ 0xFFFF8 (or 0x7FFF8 for K64) (8-bit)
 */
export function detectHondaChecksumLayout(
  bytes: Uint8Array,
  explicitAlgo?: ChecksumAlgorithm
): DetectedHondaChecksumLayout {
  const len = bytes.length;
  const endAddr = Math.max(0, len - 1);

  if (explicitAlgo === 'shindengen-acg-native' || (!explicitAlgo && isShindengenAcgRom(bytes))) {
    return {
      flashStartOffset: 0x0000,
      label: `Honda ACG Shindengen (${(len / 1024).toFixed(0)} KB · 5A5A5A5A · Flasher Native)`,
      region: {
        id: 'auto-honda-shindengen-acg',
        title: 'Honda ACG Shindengen (Trailer 5A5A5A5A · Flasher Native)',
        algorithm: 'shindengen-acg-native',
        startAddress: 0,
        endAddress: endAddr,
        storeAddress: Math.max(0, len - 4),
        storeSizeBits: 32,
        lsbFirst: false,
      },
    };
  }

  if (explicitAlgo === 'honda-sh705x-32bit') {
    const storeAddr = len === 262144 ? 0x3fffc : len === 524288 ? 0x7fffc : Math.max(0, len - 4);
    return {
      flashStartOffset: 0x0000,
      label: 'Honda SH705x 32-bit Block Sum',
      region: {
        id: 'auto-honda-sh705x-32',
        title: 'Main Flash ROM (32-bit SH705x)',
        algorithm: 'honda-sh705x-32bit',
        startAddress: 0,
        endAddress: endAddr,
        storeAddress: storeAddr,
        storeSizeBits: 32,
        lsbFirst: false,
      },
    };
  }

  if (explicitAlgo === 'honda-sh725xx-crc16') {
    return {
      flashStartOffset: 0x0000,
      label: 'Honda SH725xx CRC-16',
      region: {
        id: 'auto-honda-sh725xx-crc16',
        title: 'Main Flash ROM (CRC-16)',
        algorithm: 'honda-sh725xx-crc16',
        startAddress: 0,
        endAddress: endAddr,
        storeAddress: Math.max(0, len - 2),
        storeSizeBits: 16,
        lsbFirst: false,
      },
    };
  }

  // 48 KB M16C (e.g., MSX125 2013-2015 K26-911/931, Dream KZV-T03)
  if (len === 49152) {
    const algo = explicitAlgo === 'keihin-16bit-sum' ? 'keihin-16bit-sum' : 'keihin-8bit-twos';
    const bits: 8 | 16 = algo === 'keihin-16bit-sum' ? 16 : 8;
    const storeAddress = algo === 'keihin-16bit-sum' ? 0xbffe : 0x0000;
    return {
      flashStartOffset: 0x4000,
      label: 'Honda 48 KB M16C (Start 0x4000 · Checksum 0x0)',
      region: {
        id: 'auto-honda-48kb-m16c',
        title: 'Honda 48 KB M16C ROM (Start 0x4000 · CS 0x0)',
        algorithm: algo,
        startAddress: 0x0000,
        endAddress: 0xbfff,
        storeAddress,
        storeSizeBits: bits,
        lsbFirst: false,
      },
    };
  }

  // 56 KB (e.g., CBR250R KYJ, KYT, KTW)
  if (len === 57344) {
    return {
      flashStartOffset: 0x0000,
      label: 'Honda 56 KB (Start 0x0 · Checksum 0xDFEF)',
      region: {
        id: 'auto-honda-56kb',
        title: 'Honda 56 KB ROM (CS @ 0xDFEF)',
        algorithm: 'keihin-8bit-twos',
        startAddress: 0x0000,
        endAddress: 0xdfff,
        storeAddress: 0xdfef,
        storeSizeBits: 8,
        lsbFirst: false,
      },
    };
  }

  // 64 KB M16C (e.g., MSX125 K26-B13/C31, Wave 110i K03, CRF110F KYK, 64KB Keihin)
  if (len === 65536) {
    const algo = explicitAlgo === 'keihin-16bit-sum' ? 'keihin-16bit-sum' : 'keihin-8bit-twos';
    const bits: 8 | 16 = algo === 'keihin-16bit-sum' ? 16 : 8;
    const storeAddress = algo === 'keihin-16bit-sum' ? 0xfffe : 0x0000;
    return {
      flashStartOffset: 0x8000,
      label: 'Honda 64 KB M16C (Start 0x8000 · Checksum 0x0)',
      region: {
        id: 'auto-honda-64kb-m16c',
        title: 'Honda 64 KB M16C ROM (Start 0x8000 · CS 0x0)',
        algorithm: algo,
        startAddress: 0x0000,
        endAddress: 0xffff,
        storeAddress,
        storeSizeBits: bits,
        lsbFirst: false,
      },
    };
  }

  // 92 KB / 96 KB M16C (e.g., Z125M K0F-A01)
  if (len === 94208 || len === 98304) {
    return {
      flashStartOffset: 0x8000,
      label: 'Honda 92/96 KB M16C (Start 0x8000 · Checksum 0x0)',
      region: {
        id: 'auto-honda-96kb-m16c',
        title: 'Honda 92/96 KB M16C ROM (Start 0x8000 · CS 0x0)',
        algorithm: 'keihin-8bit-twos',
        startAddress: 0x0000,
        endAddress: endAddr,
        storeAddress: 0x0000,
        storeSizeBits: 8,
        lsbFirst: false,
      },
    };
  }

  // 256 KB Keihin SH705x (e.g., CB650F MJE, CBR500R MGZ, CBR1000RR MEL/MFL)
  if (len === 262144) {
    return {
      flashStartOffset: 0x0000,
      label: 'Honda 256 KB Keihin (Start 0x0 · Checksum 0x3FFF8)',
      region: {
        id: 'auto-honda-256kb',
        title: 'Honda 256 KB ROM (CS @ 0x3FFF8)',
        algorithm: 'keihin-8bit-twos',
        startAddress: 0x0000,
        endAddress: 0x3ffff,
        storeAddress: 0x3fff8,
        storeSizeBits: 8,
        lsbFirst: false,
      },
    };
  }

  // 512 KB Keihin (e.g., X-ADV 750 MKH, NC750 MJL, CBR650R MKY)
  if (len === 524288) {
    return {
      flashStartOffset: 0x0000,
      label: 'Honda 512 KB Keihin (Start 0x0 · Checksum 0x7FFF8)',
      region: {
        id: 'auto-honda-512kb',
        title: 'Honda 512 KB ROM (CS @ 0x7FFF8)',
        algorithm: 'keihin-8bit-twos',
        startAddress: 0x0000,
        endAddress: 0x7ffff,
        storeAddress: 0x7fff8,
        storeSizeBits: 8,
        lsbFirst: false,
      },
    };
  }

  // 768 KB Keihin (e.g., ADV350 KN6) — checksum region starts at 0x10000
  if (len === 786432) {
    return {
      flashStartOffset: 0x0000,
      label: 'Honda 768 KB Keihin (Range 0x10000–0xBFFFF · CS 0xBFFF8)',
      region: {
        id: 'auto-honda-768kb',
        title: 'Honda 768 KB ROM (0x10000..0xBFFFF · CS @ 0xBFFF8)',
        algorithm: 'keihin-8bit-twos',
        startAddress: 0x10000,
        endAddress: 0xbffff,
        storeAddress: 0xbfff8,
        storeSizeBits: 8,
        lsbFirst: false,
      },
    };
  }

  // 1024 KB Keihin (CBR1000RR MKF @ 0xFFFF8, or CBR250RR K64 @ 0x7FFF8)
  if (len === 1048576) {
    const isK64Style =
      is8BitSumZero(bytes, 0x00000, 0x7ffff) && !is8BitSumZero(bytes, 0x00000, 0xfffff);
    return {
      flashStartOffset: 0x0000,
      label: isK64Style
        ? 'Honda 1024 KB K64 (Start 0x0 · Checksum 0x7FFF8)'
        : 'Honda 1024 KB Keihin (Start 0x0 · Checksum 0xFFFF8)',
      region: {
        id: 'auto-honda-1024kb',
        title: isK64Style
          ? 'Honda 1024 KB ROM (CS @ 0x7FFF8)'
          : 'Honda 1024 KB ROM (CS @ 0xFFFF8)',
        algorithm: 'keihin-8bit-twos',
        startAddress: 0x0000,
        endAddress: isK64Style ? 0x7ffff : 0xfffff,
        storeAddress: isK64Style ? 0x7fff8 : 0xffff8,
        storeSizeBits: 8,
        lsbFirst: false,
      },
    };
  }

  // 32 KB (older Thai Keihin K58 / K59 / KWW / KWB / K36)
  if (len === 32768) {
    if (explicitAlgo === 'keihin-8bit-twos' || (!explicitAlgo && is8BitSumZero(bytes, 0, 32767))) {
      const storeAt0 = bytes[0] !== 0xff && bytes[0x7fff] === 0xff;
      return {
        flashStartOffset: 0x0000,
        label: `Honda 32 KB (8-bit · CS 0x${storeAt0 ? '0' : '7FFF'})`,
        region: {
          id: 'auto-honda-32kb-8bit',
          title: `Honda 32 KB ROM (8-bit · CS @ 0x${storeAt0 ? '0000' : '7FFF'})`,
          algorithm: 'keihin-8bit-twos',
          startAddress: 0x0000,
          endAddress: 0x7fff,
          storeAddress: storeAt0 ? 0x0000 : 0x7fff,
          storeSizeBits: 8,
          lsbFirst: false,
        },
      };
    }
    return {
      flashStartOffset: 0x0000,
      label: 'Honda 32 KB (16-bit · CS 0x7FFE)',
      region: {
        id: 'auto-honda-32kb-16bit',
        title: 'Honda 32 KB ROM (16-bit · CS @ 0x7FFE)',
        algorithm: 'keihin-16bit-sum',
        startAddress: 0x0000,
        endAddress: 0x7fff,
        storeAddress: 0x7ffe,
        storeSizeBits: 16,
        lsbFirst: false,
      },
    };
  }

  // Generic fallback for non-standard ROM sizes
  const algo = explicitAlgo || 'keihin-8bit-twos';
  const bits = getChecksumBitWidth(algo);
  return {
    flashStartOffset: 0x0000,
    label: `Auto ROM (${(len / 1024).toFixed(0)} KB)`,
    region: {
      id: 'auto-full-rom',
      title: 'Main Flash ROM Block (Auto-Detected)',
      algorithm: algo,
      startAddress: 0,
      endAddress: endAddr,
      storeAddress: Math.max(0, len - bits / 8),
      storeSizeBits: bits,
      lsbFirst: false,
    },
  };
}

export function computeBlockChecksum(
  bytes: Uint8Array,
  region: XdfChecksumRegion
): number {
  const start = Math.max(0, region.startAddress);
  const end = Math.min(bytes.length - 1, region.endAddress);
  const storeBytes = region.storeSizeBits / 8;

  const isInsideStore = (idx: number) =>
    idx >= region.storeAddress && idx < region.storeAddress + storeBytes;

  switch (region.algorithm) {
    case 'keihin-8bit-twos': {
      let sum = 0;
      for (let i = start; i <= end; i++) {
        if (isInsideStore(i)) continue;
        sum = (sum + bytes[i]) & 0xff;
      }
      const target = region.targetSum ?? 0;
      return (target - sum) & 0xff;
    }

    case 'keihin-16bit-sum': {
      let sum = 0;
      for (let i = start; i <= end; i += 2) {
        if (isInsideStore(i)) continue;
        const word =
          i + 1 <= end
            ? readUintFromBuffer(bytes, i, 16, region.lsbFirst)
            : bytes[i];
        sum = (sum + word) & 0xffff;
      }
      // Two's complement 16-bit checksum
      return (0x10000 - sum) & 0xffff;
    }

    case 'honda-sh705x-32bit': {
      let sum = 0;
      for (let i = start; i + 3 <= end; i += 4) {
        if (isInsideStore(i)) continue;
        const dword = readUintFromBuffer(bytes, i, 32, region.lsbFirst);
        sum = (sum + dword) >>> 0;
      }
      return (0x100000000 - sum) >>> 0;
    }

    case 'honda-sh725xx-crc16': {
      // CRC-16/CCITT-FALSE over region excluding store address
      let crc = 0xffff;
      for (let i = start; i <= end; i++) {
        if (isInsideStore(i)) continue;
        crc ^= bytes[i] << 8;
        for (let bit = 0; bit < 8; bit++) {
          if (crc & 0x8000) {
            crc = ((crc << 1) ^ 0x1021) & 0xffff;
          } else {
            crc = (crc << 1) & 0xffff;
          }
        }
      }
      return crc & 0xffff;
    }

    case 'shindengen-acg-native': {
      return 0x5a5a5a5a;
    }
  }
}

export function isChecksumRegionCompatible(
  region: XdfChecksumRegion,
  romLength: number
): boolean {
  if (romLength <= 0) return false;
  if (region.endAddress <= region.startAddress || region.endAddress >= romLength) {
    return false;
  }
  const storeBytes = region.storeSizeBits / 8;
  if (region.storeAddress < 0 || region.storeAddress + storeBytes > romLength) {
    return false;
  }
  // For standard Keihin M16C / 32KB / 48KB / 64KB ROMs, a full-ROM region starting at 0x0000
  // must match the actual ROM size (prevents a 32KB 0x0000..0x7FFF @ 0x7FFE region leaking onto 48KB/64KB ROMs)
  if (
    (romLength === 32768 || romLength === 49152 || romLength === 65536) &&
    region.startAddress === 0 &&
    region.endAddress !== romLength - 1
  ) {
    return false;
  }
  return true;
}

export function resolveEffectiveChecksumRegions(
  bytes: Uint8Array,
  regions: XdfChecksumRegion[],
  fallbackAlgo?: ChecksumAlgorithm,
  storeAddressOverride?: number
): XdfChecksumRegion[] {
  const clampStoreAddr = (addr: number, bits: 8 | 16 | 32) =>
    Math.max(0, Math.min(Math.max(0, bytes.length - bits / 8), addr));

  // If ROM carries the Shindengen ACG 5A 5A 5A 5A trailer and XDF had no matching region,
  // never force a Keihin 8-bit/16-bit fallback that would corrupt 0x3FFF8 or 0x5FFFF.
  const isShindengen = isShindengenAcgRom(bytes);
  const compatibleRegions = regions.filter((r) => isChecksumRegionCompatible(r, bytes.length));

  if (compatibleRegions.length > 0 && !(isShindengen && compatibleRegions[0]?.algorithm !== 'shindengen-acg-native' && (!fallbackAlgo || fallbackAlgo === 'shindengen-acg-native'))) {
    return compatibleRegions.map((r, idx) => {
      const effectiveAlgo = fallbackAlgo ?? r.algorithm;
      const effectiveBits =
        effectiveAlgo === r.algorithm ? r.storeSizeBits : getChecksumBitWidth(effectiveAlgo);
      const baseStore =
        idx === 0 && storeAddressOverride !== undefined && Number.isFinite(storeAddressOverride)
          ? clampStoreAddr(storeAddressOverride, effectiveBits)
          : clampStoreAddr(r.storeAddress, effectiveBits);
      return {
        ...r,
        algorithm: effectiveAlgo,
        storeSizeBits: effectiveBits,
        storeAddress: baseStore,
      };
    });
  }

  // If XDF had regions for a different ROM size (e.g., 32KB keihin-16bit-sum) and fallbackAlgo came from it,
  // avoid forcing a mismatched 32KB algorithm onto a 48KB/64KB ROM (or onto Shindengen 5A5A5A5A ROMs).
  const hadMismatchedRegions = regions.length > 0;
  const effectiveFallback =
    isShindengen && (fallbackAlgo === 'keihin-8bit-twos' || fallbackAlgo === 'keihin-16bit-sum')
      ? undefined
      : hadMismatchedRegions &&
          (bytes.length === 49152 || bytes.length === 65536) &&
          fallbackAlgo === regions[0]?.algorithm
        ? undefined
        : fallbackAlgo;

  const detected = detectHondaChecksumLayout(bytes, effectiveFallback);
  const region = { ...detected.region };
  if (storeAddressOverride !== undefined && Number.isFinite(storeAddressOverride)) {
    region.storeAddress = clampStoreAddr(storeAddressOverride, region.storeSizeBits);
  }
  return [region];
}

export function verifyAllChecksums(
  bytes: Uint8Array,
  regions: XdfChecksumRegion[],
  fallbackAlgo?: ChecksumAlgorithm,
  storeAddressOverride?: number
): ChecksumBlockResult[] {
  const effectiveRegions = resolveEffectiveChecksumRegions(
    bytes,
    regions,
    fallbackAlgo,
    storeAddressOverride
  );

  return effectiveRegions.map((region) => {
    const storedValue = readUintFromBuffer(
      bytes,
      region.storeAddress,
      region.storeSizeBits,
      region.lsbFirst
    );
    const computedValue = computeBlockChecksum(bytes, region);
    return {
      id: region.id,
      title: region.title,
      algorithm: region.algorithm,
      startAddress: region.startAddress,
      endAddress: region.endAddress,
      storeAddress: region.storeAddress,
      storedValue,
      computedValue,
      isValid: storedValue === computedValue,
    };
  });
}

export function fixAllChecksums(
  bytes: Uint8Array,
  regions: XdfChecksumRegion[],
  fallbackAlgo?: ChecksumAlgorithm,
  storeAddressOverride?: number
): { updatedBytes: Uint8Array; results: ChecksumBlockResult[]; patchedCount: number } {
  const updatedBytes = new Uint8Array(bytes);
  const effectiveRegions = resolveEffectiveChecksumRegions(
    updatedBytes,
    regions,
    fallbackAlgo,
    storeAddressOverride
  );
  const initialResults = verifyAllChecksums(
    updatedBytes,
    effectiveRegions
  );
  let patchedCount = 0;

  effectiveRegions.forEach((region, idx) => {
    const res = initialResults[idx];
    if (!res.isValid) {
      writeUintToBuffer(
        updatedBytes,
        region.storeAddress,
        res.computedValue,
        region.storeSizeBits,
        region.lsbFirst
      );
      patchedCount++;
    }
  });

  const finalResults = verifyAllChecksums(
    updatedBytes,
    effectiveRegions
  );
  return { updatedBytes, results: finalResults, patchedCount };
}

export function formatHexValue(value: number, bits: 8 | 16 | 32): string {
  const hexDigits = bits / 4;
  return '0x' + (value >>> 0).toString(16).toUpperCase().padStart(hexDigits, '0');
}

export function formatAddress(address: number): string {
  return '0x' + address.toString(16).toUpperCase().padStart(5, '0');
}
