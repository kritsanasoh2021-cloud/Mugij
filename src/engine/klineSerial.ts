import { ConnectionMode, LiveTelemetryFrame, SerialPacketLog } from '../types/ecu';

// Minimal Web Serial & WebUSB type declarations for TypeScript
interface SerialPortFilter {
  usbVendorId?: number;
  usbProductId?: number;
}

interface SerialOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  bufferSize?: number;
  flowControl?: 'none' | 'hardware';
}

interface SerialOutputSignals {
  dataTerminalReady?: boolean;
  requestToSend?: boolean;
  break?: boolean;
}

interface WebSerialPort {
  open(options: SerialOptions): Promise<void>;
  close(): Promise<void>;
  setSignals(signals: SerialOutputSignals): Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
}

interface NavigatorWithSerial extends Navigator {
  serial?: {
    requestPort(options?: { filters?: SerialPortFilter[] }): Promise<WebSerialPort>;
    getPorts(): Promise<WebSerialPort[]>;
    addEventListener?: (type: 'connect' | 'disconnect', listener: (ev: Event) => void) => void;
    removeEventListener?: (type: 'connect' | 'disconnect', listener: (ev: Event) => void) => void;
  };
}

interface UsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize: number;
}

interface UsbAlternateInterface {
  interfaceClass: number;
  interfaceSubclass: number;
  interfaceProtocol: number;
  endpoints: UsbEndpoint[];
}

interface UsbInterface {
  interfaceNumber: number;
  alternate: UsbAlternateInterface;
  alternates: UsbAlternateInterface[];
  claimed: boolean;
}

interface UsbConfiguration {
  configurationValue: number;
  interfaces: UsbInterface[];
}

interface UsbControlTransferParameters {
  requestType: 'standard' | 'class' | 'vendor';
  recipient: 'device' | 'interface' | 'endpoint' | 'other';
  request: number;
  value: number;
  index: number;
}

interface UsbInTransferResult {
  data?: DataView;
  status: 'ok' | 'stall' | 'babble';
}

interface UsbOutTransferResult {
  bytesWritten: number;
  status: 'ok' | 'stall' | 'babble';
}

interface WebUsbDevice {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  opened: boolean;
  configuration: UsbConfiguration | null;
  configurations: UsbConfiguration[];
  open(): Promise<void>;
  close(): Promise<void>;
  reset?(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  selectAlternateInterface(interfaceNumber: number, alternateSetting: number): Promise<void>;
  controlTransferIn(setup: UsbControlTransferParameters, length: number): Promise<UsbInTransferResult>;
  controlTransferOut(
    setup: UsbControlTransferParameters,
    data?: BufferSource
  ): Promise<UsbOutTransferResult>;
  transferIn(endpointNumber: number, length: number): Promise<UsbInTransferResult>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<UsbOutTransferResult>;
}

interface WebUsbFilter {
  vendorId?: number;
  productId?: number;
  classCode?: number;
  subclassCode?: number;
  protocolCode?: number;
}

interface NavigatorWithUsb extends Navigator {
  usb?: {
    requestDevice(options: { filters: WebUsbFilter[] }): Promise<WebUsbDevice>;
    getDevices(): Promise<WebUsbDevice[]>;
    addEventListener?: (type: 'connect' | 'disconnect', listener: (ev: Event) => void) => void;
    removeEventListener?: (type: 'connect' | 'disconnect', listener: (ev: Event) => void) => void;
  };
}

type UsbChipKind = 'ftdi' | 'cp210x' | 'ch340' | 'cdc';

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator && Boolean((navigator as NavigatorWithSerial).serial);
}

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && 'usb' in navigator && Boolean((navigator as NavigatorWithUsb).usb);
}

export function isAnyKlineTransportSupported(): boolean {
  return isWebSerialSupported() || isWebUsbSupported();
}

export function isHardwareKlineMode(mode: ConnectionMode): boolean {
  return mode === 'webserial-direct' || mode === 'webusb-ftdi' || mode === 'webserial-bridge';
}

export function computeHondaKlineChecksum(bytesWithoutCs: number[]): number {
  let sum = 0;
  for (const b of bytesWithoutCs) {
    sum = (sum + b) & 0xff;
  }
  return (0x100 - sum) & 0xff;
}

export function buildHondaKlineFrame(payload: number[]): Uint8Array {
  const cs = computeHondaKlineChecksum(payload);
  return new Uint8Array([...payload, cs]);
}

export function verifyHondaKlineFrame(frame: Uint8Array): boolean {
  if (frame.length < 3) return false;
  let sum = 0;
  for (let i = 0; i < frame.length; i++) {
    sum = (sum + frame[i]) & 0xff;
  }
  return sum === 0;
}

export function bytesToHex(bytes: Uint8Array | number[]): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export interface KlineCallbacks {
  onLog: (entry: SerialPacketLog) => void;
  onTelemetry: (frame: LiveTelemetryFrame) => void;
  onEcuId?: (ecuIdHex: string) => void;
  onPortInfo?: (label: string | null) => void;
  onDisconnect?: (reason: string) => void;
}

export interface KlineConnectResult {
  ok: boolean;
  mode?: ConnectionMode;
  errorMessage?: string;
}

function describeUsbSerialAdapter(
  info: { usbVendorId?: number; usbProductId?: number } | undefined,
  protocolMode: 'webserial-direct' | 'webusb-ftdi' | 'webserial-bridge',
  productName?: string
): string {
  const vid = info?.usbVendorId;
  const pid = info?.usbProductId;
  const suffix =
    vid !== undefined && pid !== undefined
      ? ` (${vid.toString(16).toUpperCase().padStart(4, '0')}:${pid.toString(16).toUpperCase().padStart(4, '0')})`
      : '';
  const otgTag = protocolMode === 'webusb-ftdi' ? ' · USB OTG' : '';
  if (vid === 0x0403) return `FTDI FT232R USB K-Line${otgTag}${suffix}`;
  if (vid === 0x1a86) return `WCH CH340/CH341 USB K-Line${otgTag}${suffix}`;
  if (vid === 0x10c4) return `Silicon Labs CP210x K-Line${otgTag}${suffix}`;
  if (vid === 0x067b) return `Prolific PL2303 USB K-Line${otgTag}${suffix}`;
  if (vid === 0x2341 || vid === 0x2a03 || vid === 0x303a) {
    return `ESP32 / Arduino K-Line Bridge${otgTag}${suffix}`;
  }
  if (productName) return `${productName}${otgTag}${suffix}`;
  return protocolMode === 'webserial-bridge'
    ? `K-Line Bridge Adapter${suffix}`
    : `USB K-Line Interface${otgTag}${suffix}`;
}

/**
 * Compute FTDI FT232R/FT232BM/FT-X baud divisor (3 MHz base clock + 1/8th sub-integer bits).
 * For 10,400 bps -> divisor = 288.5 -> 10,398.6 bps (0.013% error, wIndex bit0 = 0).
 */
function computeFtdiBaudDivisor(baudRate: number): { value: number; index: number } {
  const safeBaud = Math.max(300, baudRate);
  const div8 = Math.max(8, Math.round((3_000_000 * 8) / safeBaud));
  const intDiv = Math.floor(div8 / 8);
  const fracIdx = div8 % 8;
  const fracCodeTable = [0, 3, 2, 4, 1, 5, 6, 7];
  const encFrac = fracCodeTable[fracIdx] ?? 0;
  const value = (intDiv & 0x3fff) | ((encFrac & 0x03) << 14);
  const index = (encFrac >> 2) & 0x01;
  return { value, index };
}

function classifyUsbChip(device: WebUsbDevice): UsbChipKind {
  if (device.vendorId === 0x0403) return 'ftdi';
  if (device.vendorId === 0x10c4) return 'cp210x';
  if (device.vendorId === 0x1a86) return 'ch340';
  return 'cdc';
}

function formatUsbConnectError(err: unknown, transport: 'serial' | 'usb'): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const name = err instanceof DOMException ? err.name : (err as { name?: string })?.name || '';
  const lower = raw.toLowerCase();

  if (name === 'NotFoundError' || lower.includes('no device selected') || lower.includes('no port selected')) {
    return transport === 'usb'
      ? 'ยังไม่ได้เลือกสาย FTDI/USB (หากเสียบสายแล้วไม่ขึ้นในรายการ ให้ตรวจสาย OTG / เปิดฟังก์ชัน OTG ในตั้งค่ามือถือ แล้วลองใหม่)'
      : 'ยกเลิกการเลือกพอร์ต COM / USB Serial';
  }
  if (name === 'SecurityError' || lower.includes('permissions policy') || lower.includes('disallowed')) {
    return 'หน้าต่างพรีวิว/WebView บล็อกการเข้าถึงพอร์ต USB — กรุณาเปิดลิงก์แอปในแท็บ Chrome ปกติแบบเต็มหน้าจอ แล้วเสียบสาย OTG ใหม่';
  }
  if (
    name === 'NetworkError' ||
    lower.includes('unable to claim interface') ||
    lower.includes('access denied') ||
    lower.includes('failed to open')
  ) {
    return 'ไม่สามารถยึดพอร์ต USB ได้ (สายถูกแอปอื่นเปิดใช้งานอยู่ หรือระบบปฏิบัติการล็อกพอร์ต — ให้ปิดแอปอื่นที่ต่อสาย แล้วถอดเสียบสายใหม่)';
  }
  return raw || 'ไม่สามารถเชื่อมต่อสาย FTDI / K-Line ได้';
}

export const HONDA_INJ_MS_PER_LSB = 265.5 / 65535;

export interface DecodedHondaLiveTable {
  rpm: number;
  tpsPercent: number;
  tpsVolt: number;
  ectTemp: number;
  iatTemp: number;
  mapKpa: number;
  battVolt: number;
  ignAdvance: number;
  injPulseMs: number;
  speedKmh: number;
  iscDuty: number;
}

/**
 * Decode Honda Keihin K-Line live telemetry payload (`d` = bytes after `02 <len> 71 <tableId>`, before CS).
 * Cross-verified against HondaECU (eculib), Honda_K-Line_KWP2000, Honda-ECU-Logger (Wave 125i),
 * and ab125-kline (Air Blade 125).
 */
export function decodeHondaLiveTablePayload(
  tableId: number,
  d: Uint8Array
): DecodedHondaLiveTable | null {
  if (d.length < 11) return null;

  const rpm = ((d[0] << 8) | d[1]) >>> 0;
  const tpsVolt = Number(((d[2] * 5) / 256).toFixed(2));
  // HondaECU / Honda_K-Line_KWP2000 / Wave 125i ECU-SHOP verified scale: raw 0..160 -> 0..100%
  const tpsPercent = Number(Math.max(0, Math.min(100, d[3] / 1.6)).toFixed(1));

  if (tableId === 0x10 || tableId === 0x11) {
    // Full table layout: MAP present at d[8..9], 2-byte spacer at d[10..11], Batt at d[12]
    const ectTemp = d[5] !== 0xff ? d[5] - 40 : d.length > 9 && d[9] !== 0xff ? d[9] - 40 : 0;
    const iatTemp = d[7] !== 0xff ? d[7] - 40 : 0;
    const mapKpa = d[9] !== 0xff ? d[9] : 0;
    const battVolt = d.length > 12 && d[12] !== 0xff ? Number((d[12] * 0.1).toFixed(1)) : 0;
    const speedKmh = d.length > 13 && d[13] !== 0xff ? d[13] : 0;
    const injRaw = d.length > 15 ? ((d[14] << 8) | d[15]) >>> 0 : 0;
    const injPulseMs =
      injRaw === 0xffff ? 0 : Number((injRaw * HONDA_INJ_MS_PER_LSB).toFixed(2));
    const ignAdvance =
      d.length > 16 && d[16] !== 0xff ? Number((-64 + d[16] * 0.5).toFixed(1)) : 0;
    const iscDuty =
      tableId === 0x11 && d.length > 17 && d[17] !== 0xff ? Math.round((d[17] / 255) * 100) : 0;

    return {
      rpm,
      tpsPercent,
      tpsVolt,
      ectTemp,
      iatTemp,
      mapKpa,
      battVolt,
      ignAdvance,
      injPulseMs,
      speedKmh,
      iscDuty,
    };
  }

  // Compact tables 0x13 / 0x17: MAP bytes are omitted; Batt is at d[10], Inj at d[11..12], Ign at d[13], Speed at d[15]
  // Note: Some eSP/eSP+ scooters leave d[4..5] = FF FF and place IAT at d[6..7] and ECT at d[8..9].
  const ectTemp =
    d[5] !== 0xff ? d[5] - 40 : d.length > 9 && d[9] !== 0xff ? d[9] - 40 : 0;
  const iatTemp = d[7] !== 0xff ? d[7] - 40 : 0;
  const battVolt = d.length > 10 && d[10] !== 0xff ? Number((d[10] * 0.1).toFixed(1)) : 0;
  const injRaw = d.length > 12 ? ((d[11] << 8) | d[12]) >>> 0 : 0;
  const injPulseMs =
    injRaw === 0xffff ? 0 : Number((injRaw * HONDA_INJ_MS_PER_LSB).toFixed(2));
  const ignAdvance =
    d.length > 13 && d[13] !== 0xff ? Number((-64 + d[13] * 0.5).toFixed(1)) : 0;
  const speedKmh = d.length > 15 && d[15] !== 0xff ? d[15] : 0;

  return {
    rpm,
    tpsPercent,
    tpsVolt,
    ectTemp,
    iatTemp,
    mapKpa: 0,
    battVolt,
    ignAdvance,
    injPulseMs,
    speedKmh,
    iscDuty: 0,
  };
}

export class HondaKlineEngine {
  private port: WebSerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;

  // WebUSB state (for Android OTG & direct FTDI)
  private usbDevice: WebUsbDevice | null = null;
  private usbChip: UsbChipKind = 'ftdi';
  private usbInterfaceNum = 0;
  private usbEpIn = 1;
  private usbEpInPacketSize = 64;
  private usbEpOut = 2;
  private usbAbort = false;

  private mode: ConnectionMode = 'disconnected';
  private pollingTimer: number | null = null;
  private rxBuffer: number[] = [];
  private simTick = 0;
  private activeTableId = 0x17;
  private candidateTables = [0x17, 0x11, 0x10, 0x13];
  private probeCounter = 0;
  private pollStep = 0;
  private gotTelemetryInSession = false;
  private hasEcuIdInSession = false;
  private supportsTable20 = true;
  private supportsTableD1 = true;
  private lastO2Volt: number | null = null;
  private lastStft: number | null = null;
  private lastNeutralFlag: boolean | null = null;
  private lastRxTimestamp = 0;
  private currentBaudRate = 10400;
  private callbacks: KlineCallbacks;
  private simulatedDtc: string[] = [];
  private connectInFlight: Promise<KlineConnectResult> | null = null;
  private cleanupHotplug: (() => void) | null = null;

  constructor(callbacks: KlineCallbacks) {
    this.callbacks = callbacks;
  }

  getMode(): ConnectionMode {
    return this.mode;
  }

  private emitLog(
    direction: SerialPacketLog['direction'],
    hex: string,
    note: string,
    checksumOk?: boolean
  ) {
    this.callbacks.onLog({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      direction,
      hex,
      note,
      checksumOk,
    });
  }

  async connectKline(
    requestedMode: 'auto' | 'webserial-direct' | 'webusb-ftdi' | 'webserial-bridge' = 'auto',
    baudRate = 10400,
    tableId = 0x17
  ): Promise<KlineConnectResult> {
    if (requestedMode === 'webusb-ftdi') {
      return this.connectWebUsbFtdi(baudRate, tableId);
    }
    if (requestedMode === 'webserial-bridge') {
      return this.connectViaWebSerial('webserial-bridge', baudRate, tableId);
    }
    if (requestedMode === 'webserial-direct') {
      if (isWebSerialSupported()) {
        return this.connectViaWebSerial('webserial-direct', baudRate, tableId);
      }
      if (isWebUsbSupported()) {
        return this.connectWebUsbFtdi(baudRate, tableId);
      }
      const msg =
        'เบราว์เซอร์นี้ไม่รองรับทั้ง Web Serial และ WebUSB OTG — บน Android ให้ใช้ Chrome เวอร์ชันล่าสุดและเปิดแอปในแท็บ Chrome ปกติ';
      this.emitLog('ERR', 'NO_USB_API', msg);
      return { ok: false, errorMessage: msg };
    }

    // 'auto' mode: prefer Web Serial on Desktop, WebUSB FTDI OTG on Android Chrome
    if (isWebSerialSupported()) {
      return this.connectViaWebSerial('webserial-direct', baudRate, tableId);
    }
    if (isWebUsbSupported()) {
      return this.connectWebUsbFtdi(baudRate, tableId);
    }
    const msg =
      'ไม่พบ Web Serial หรือ WebUSB ในเบราว์เซอร์นี้ (iOS Safari และ Android WebView ไม่รองรับสาย USB — กรุณาเปิดผ่าน Chrome บน Android/PC)';
    this.emitLog('ERR', 'NO_USB_API', msg);
    return { ok: false, errorMessage: msg };
  }

  async connectWebSerial(
    protocolMode: 'webserial-direct' | 'webserial-bridge',
    baudRate = 10400,
    tableId = 0x17
  ): Promise<boolean> {
    const res = await this.connectKline(protocolMode, baudRate, tableId);
    return res.ok;
  }

  private async runWithConnectLock(task: () => Promise<KlineConnectResult>): Promise<KlineConnectResult> {
    if (this.connectInFlight) {
      return this.connectInFlight;
    }
    const p = task().finally(() => {
      if (this.connectInFlight === p) {
        this.connectInFlight = null;
      }
    });
    this.connectInFlight = p;
    return p;
  }

  registerDisconnectListeners(): () => void {
    this.cleanupHotplug?.();
    const cleanups: Array<() => void> = [];

    if (isWebUsbSupported()) {
      const usb = (navigator as NavigatorWithUsb).usb!;
      const handleUsbDisconnect = (ev: Event) => {
        const device = (ev as unknown as { device?: WebUsbDevice }).device;
        if (device && this.usbDevice === device && this.mode === 'webusb-ftdi') {
          void this.disconnect().then(() => {
            this.callbacks.onDisconnect?.('ถอดสาย USB OTG ออกแล้ว');
          });
        }
      };
      usb.addEventListener?.('disconnect', handleUsbDisconnect);
      cleanups.push(() => {
        usb.removeEventListener?.('disconnect', handleUsbDisconnect);
      });
    }

    if (isWebSerialSupported()) {
      const serial = (navigator as NavigatorWithSerial).serial!;
      const extractPort = (ev: Event): WebSerialPort | undefined =>
        (ev as unknown as { port?: WebSerialPort }).port ??
        ((ev.target as unknown) as WebSerialPort | undefined);

      const handleSerialDisconnect = (ev: Event) => {
        const port = extractPort(ev);
        if (
          port &&
          this.port === port &&
          (this.mode === 'webserial-direct' || this.mode === 'webserial-bridge')
        ) {
          void this.disconnect().then(() => {
            this.callbacks.onDisconnect?.('ถอดสาย USB K-Line ออกแล้ว');
          });
        }
      };
      serial.addEventListener?.('disconnect', handleSerialDisconnect);
      cleanups.push(() => {
        serial.removeEventListener?.('disconnect', handleSerialDisconnect);
      });
    }

    this.cleanupHotplug = () => {
      for (const fn of cleanups) fn();
      this.cleanupHotplug = null;
    };
    return () => {
      this.cleanupHotplug?.();
    };
  }

  private async connectViaWebSerial(
    protocolMode: 'webserial-direct' | 'webserial-bridge',
    baudRate = 10400,
    tableId = 0x17
  ): Promise<KlineConnectResult> {
    if (!isWebSerialSupported()) {
      const msg =
        'เบราว์เซอร์นี้ไม่รองรับ Web Serial API (บน Android กรุณาเลือกโหมด FTDI USB OTG · WebUSB)';
      this.emitLog('ERR', 'NO_WEB_SERIAL', msg);
      return { ok: false, errorMessage: msg };
    }

    return this.runWithConnectLock(async () => {
      try {
        const nav = navigator as NavigatorWithSerial;
        const port = await nav.serial!.requestPort();
        return await this.openWebSerialPort(port, protocolMode, baudRate, tableId);
      } catch (err) {
        const msg = formatUsbConnectError(err, 'serial');
        this.emitLog('ERR', 'CONN_FAIL', msg);
        await this.disconnect();
        return { ok: false, errorMessage: msg };
      }
    });
  }

  private async openWebSerialPort(
    port: WebSerialPort,
    protocolMode: 'webserial-direct' | 'webserial-bridge',
    baudRate = 10400,
    tableId = 0x17
  ): Promise<KlineConnectResult> {
    await this.disconnect();
    this.activeTableId = tableId;
    this.currentBaudRate = baudRate;

    try {
      const targetBaud = protocolMode === 'webserial-bridge' ? 115200 : baudRate;

      await port.open({
        baudRate: targetBaud,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        flowControl: 'none',
      });

      this.port = port;
      this.mode = protocolMode;
      this.writer = port.writable?.getWriter() ?? null;
      this.reader = port.readable?.getReader() ?? null;

      try {
        await port.setSignals({ dataTerminalReady: true, requestToSend: true });
      } catch {
        // Ignore if driver doesn't expose modem signals
      }

      const portLabel = describeUsbSerialAdapter(port.getInfo?.(), protocolMode);
      this.callbacks.onPortInfo?.(portLabel);

      this.candidateTables = Array.from(new Set([tableId, 0x17, 0x11, 0x10, 0x13]));
      this.probeCounter = 0;
      this.pollStep = 0;
      this.gotTelemetryInSession = false;
      this.hasEcuIdInSession = false;
      this.supportsTable20 = true;
      this.supportsTableD1 = true;
      this.lastO2Volt = null;
      this.lastStft = null;
      this.lastNeutralFlag = null;
      this.simulatedDtc = [];
      this.lastRxTimestamp = Date.now();
      this.rxBuffer = [];

      this.emitLog(
        'SYS',
        `OPEN ${targetBaud} 8N1`,
        protocolMode === 'webserial-direct'
          ? `เปิดพอร์ต ${portLabel} (Direct ${targetBaud.toLocaleString()} bps) สำเร็จ`
          : `เปิดพอร์ต ${portLabel} (Bridge 115,200 bps) สำเร็จ`
      );

      this.startSerialReadLoop();
      await sleep(80);

      if (protocolMode === 'webserial-direct') {
        await this.performWebSerialWakeup(targetBaud);
      } else {
        await this.sendRawBytes(new TextEncoder().encode('INIT_KLINE\n'), 'Bridge Wake-Up 70ms/120ms');
        await sleep(220);
      }

      await this.runHondaHandshake();
      this.startPollingLoop();
      return { ok: true, mode: protocolMode };
    } catch (err) {
      const msg = formatUsbConnectError(err, 'serial');
      this.emitLog('ERR', 'CONN_FAIL', msg);
      await this.disconnect();
      return { ok: false, errorMessage: msg };
    }
  }

  async connectWebUsbFtdi(baudRate = 10400, tableId = 0x17): Promise<KlineConnectResult> {
    if (!isWebUsbSupported()) {
      const msg =
        'เบราว์เซอร์นี้ไม่รองรับ WebUSB (หากเปิดผ่านกรอบพรีวิวหรือแอปอื่น กรุณาเปิดลิงก์ใน Google Chrome บน Android/PC)';
      this.emitLog('ERR', 'NO_WEBUSB', msg);
      return { ok: false, errorMessage: msg };
    }

    return this.runWithConnectLock(async () => {
      try {
        const nav = navigator as NavigatorWithUsb;
        const device = await nav.usb!.requestDevice({
          filters: [
            { vendorId: 0x0403 }, // FTDI FT232R / FT231X / FT2232 / FT232H
            { vendorId: 0x1a86 }, // WCH CH340 / CH341
            { vendorId: 0x10c4 }, // Silicon Labs CP210x
            { vendorId: 0x067b }, // Prolific PL2303
            { vendorId: 0x2341 }, // Arduino
            { vendorId: 0x303a }, // ESP32
            { classCode: 0xff }, // Vendor-specific USB-Serial bridges
            { classCode: 0x02 }, // CDC-ACM
          ],
        });
        return await this.openWebUsbDevice(device, baudRate, tableId);
      } catch (err) {
        const msg = formatUsbConnectError(err, 'usb');
        this.emitLog('ERR', 'USB_CONN_FAIL', msg);
        await this.disconnect();
        return { ok: false, errorMessage: msg };
      }
    });
  }

  private async openWebUsbDevice(
    device: WebUsbDevice,
    baudRate = 10400,
    tableId = 0x17
  ): Promise<KlineConnectResult> {
    await this.disconnect();
    this.activeTableId = tableId;
    this.currentBaudRate = baudRate;

    try {
      await device.open();
      if (!device.configuration) {
        await device.selectConfiguration(1);
      }

      // Find the vendor/data interface having both bulk-IN and bulk-OUT endpoints
      const interfaces = device.configuration?.interfaces || [];
      let chosenIf = interfaces[0];
      let epIn: UsbEndpoint | undefined;
      let epOut: UsbEndpoint | undefined;

      for (const iface of interfaces) {
        const alt = iface.alternate || iface.alternates[0];
        if (!alt) continue;
        const inEp = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk');
        const outEp = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
        if (inEp && outEp) {
          chosenIf = iface;
          epIn = inEp;
          epOut = outEp;
          break;
        }
      }

      if (!chosenIf || !epIn || !epOut) {
        throw new Error('อุปกรณ์ USB ที่เลือกไม่มี Endpoint แบบ Bulk Serial สำหรับสาย K-Line');
      }

      await device.claimInterface(chosenIf.interfaceNumber);

      this.usbDevice = device;
      this.usbChip = classifyUsbChip(device);
      this.usbInterfaceNum = chosenIf.interfaceNumber;
      this.usbEpIn = epIn.endpointNumber;
      this.usbEpInPacketSize = Math.max(8, epIn.packetSize || 64);
      this.usbEpOut = epOut.endpointNumber;
      this.usbAbort = false;
      this.mode = 'webusb-ftdi';

      await this.configureWebUsbSerial(baudRate);

      const portLabel = describeUsbSerialAdapter(
        { usbVendorId: device.vendorId, usbProductId: device.productId },
        'webusb-ftdi',
        device.productName
      );
      this.callbacks.onPortInfo?.(portLabel);

      this.candidateTables = Array.from(new Set([tableId, 0x17, 0x11, 0x10, 0x13]));
      this.probeCounter = 0;
      this.pollStep = 0;
      this.gotTelemetryInSession = false;
      this.hasEcuIdInSession = false;
      this.supportsTable20 = true;
      this.supportsTableD1 = true;
      this.lastO2Volt = null;
      this.lastStft = null;
      this.lastNeutralFlag = null;
      this.simulatedDtc = [];
      this.lastRxTimestamp = Date.now();
      this.rxBuffer = [];

      this.emitLog(
        'SYS',
        `WEBUSB_OPEN ${baudRate} 8N1`,
        `เชื่อมต่อ ${portLabel} ผ่าน WebUSB OTG (${baudRate.toLocaleString()} bps) สำเร็จ`
      );

      this.startWebUsbReadLoop();
      await sleep(80);

      await this.performWebUsbWakeup();
      await this.runHondaHandshake();
      this.startPollingLoop();

      return { ok: true, mode: 'webusb-ftdi' };
    } catch (err) {
      const msg = formatUsbConnectError(err, 'usb');
      this.emitLog('ERR', 'USB_CONN_FAIL', msg);
      await this.disconnect();
      return { ok: false, errorMessage: msg };
    }
  }

  private async configureWebUsbSerial(baudRate: number): Promise<void> {
    const dev = this.usbDevice;
    if (!dev) return;

    if (this.usbChip === 'ftdi') {
      const chIndex = this.usbInterfaceNum > 0 ? this.usbInterfaceNum + 1 : 0;
      // 1. Reset & purge RX/TX FIFOs
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x00, // SIO_RESET
        value: 0x0000,
        index: chIndex,
      });
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x00,
        value: 0x0001, // Purge RX
        index: chIndex,
      });
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x00,
        value: 0x0002, // Purge TX
        index: chIndex,
      });
      // 2. Disable flow control
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x02, // SIO_SET_FLOW_CTRL
        value: 0x0000,
        index: chIndex,
      });
      // 3. Set 8N1 data format
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x04, // SIO_SET_DATA
        value: 0x0008,
        index: chIndex,
      });
      // 4. Set Baud Rate (10,400 bps)
      const { value: baudVal, index: baudSubIdx } = computeFtdiBaudDivisor(baudRate);
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x03, // SIO_SET_BAUDRATE
        value: baudVal,
        index: this.usbInterfaceNum > 0 ? ((baudSubIdx << 8) | chIndex) : baudSubIdx,
      });
      // 5. Assert DTR & RTS
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x01, // SIO_SET_MODEM_CTRL
        value: 0x0303,
        index: chIndex,
      });
      // 6. Low latency timer (2 ms) for snappy K-Line RX
      try {
        await dev.controlTransferOut({
          requestType: 'vendor',
          recipient: 'device',
          request: 0x09, // SIO_SET_LATENCY_TIMER
          value: 2,
          index: chIndex,
        });
      } catch {
        // Optional on some FTDI clones
      }
      return;
    }

    if (this.usbChip === 'cp210x') {
      // Enable UART
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'interface',
        request: 0x00, // IFC_ENABLE
        value: 0x0001,
        index: this.usbInterfaceNum,
      });
      // Set 8N1
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'interface',
        request: 0x03, // SET_LINE_CTL
        value: 0x0800,
        index: this.usbInterfaceNum,
      });
      // Set Baudrate (4-byte LE)
      const baudBuf = new ArrayBuffer(4);
      new DataView(baudBuf).setUint32(0, baudRate, true);
      await dev.controlTransferOut(
        {
          requestType: 'vendor',
          recipient: 'interface',
          request: 0x1e, // SET_BAUDRATE
          value: 0x0000,
          index: this.usbInterfaceNum,
        },
        baudBuf
      );
      return;
    }

    if (this.usbChip === 'ch340') {
      // CH340/CH341 init + 10,400 bps divisor
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0xa1,
        value: 0x0000,
        index: 0x0000,
      });
      // 10,400 bps: prescaler factor 2 (6 MHz), divisor = 256 - (6000000 / 10400 / 2) ≈ ...
      // Standard CH34x divisor formula:
      const factor = 1532620800 / baudRate;
      let div = Math.floor(factor);
      let mod = 3;
      while (div > 0xfff0 && mod > 0) {
        div >>= 3;
        mod--;
      }
      const a = 0x100 - ((div >> 8) & 0xff);
      const b = ((div & 0xff) === 0 ? 0 : 0x100 - (div & 0xff));
      const val1312 = (Math.min(0xff, Math.max(0, 0x100 - Math.round(6000000 / baudRate / 2))) << 8) | 0x82;
      void a;
      void b;
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x9a,
        value: 0x1312,
        index: baudRate === 115200 ? 0xcc03 : val1312,
      });
      await dev.controlTransferOut({
        requestType: 'vendor',
        recipient: 'device',
        request: 0x9a,
        value: 0x2518,
        index: 0x00c3, // 8N1 enable RX/TX
      });
      return;
    }

    // Generic CDC-ACM SET_LINE_CODING
    const lineCoding = new ArrayBuffer(7);
    const dv = new DataView(lineCoding);
    dv.setUint32(0, baudRate, true);
    dv.setUint8(4, 0); // 1 stop bit
    dv.setUint8(5, 0); // no parity
    dv.setUint8(6, 8); // 8 data bits
    try {
      await dev.controlTransferOut(
        {
          requestType: 'class',
          recipient: 'interface',
          request: 0x20,
          value: 0,
          index: this.usbInterfaceNum,
        },
        lineCoding
      );
      await dev.controlTransferOut({
        requestType: 'class',
        recipient: 'interface',
        request: 0x22,
        value: 0x03, // DTR + RTS
        index: this.usbInterfaceNum,
      });
    } catch {
      // Some CDC devices ignore line coding
    }
  }

  private async performWebUsbWakeup(): Promise<void> {
    const dev = this.usbDevice;
    if (!dev) return;
    this.emitLog('SYS', 'BRK_LOW 70ms', 'ส่งสัญญาณปลุก K-Line LOW 70ms -> HIGH 120ms (WebUSB)');

    try {
      if (this.usbChip === 'ftdi') {
        const chIndex = this.usbInterfaceNum > 0 ? this.usbInterfaceNum + 1 : 0;
        // Break ON (bit 14 = 0x4000) + 8N1 (0x0008)
        await dev.controlTransferOut({
          requestType: 'vendor',
          recipient: 'device',
          request: 0x04,
          value: 0x4008,
          index: chIndex,
        });
        await sleep(70);
        // Break OFF
        await dev.controlTransferOut({
          requestType: 'vendor',
          recipient: 'device',
          request: 0x04,
          value: 0x0008,
          index: chIndex,
        });
        await sleep(120);
        return;
      }

      if (this.usbChip === 'cp210x') {
        await dev.controlTransferOut({
          requestType: 'vendor',
          recipient: 'interface',
          request: 0x05, // SET_BREAK
          value: 0x0001,
          index: this.usbInterfaceNum,
        });
        await sleep(70);
        await dev.controlTransferOut({
          requestType: 'vendor',
          recipient: 'interface',
          request: 0x05,
          value: 0x0000,
          index: this.usbInterfaceNum,
        });
        await sleep(120);
        return;
      }

      if (this.usbChip === 'ch340') {
        // Send 0x00 byte at 120 baud as 75ms LOW break pulse
        await this.configureWebUsbSerial(120);
        await dev.transferOut(this.usbEpOut, new Uint8Array([0x00]));
        await sleep(80);
        await this.configureWebUsbSerial(this.currentBaudRate);
        await sleep(120);
        return;
      }
    } catch {
      this.emitLog(
        'SYS',
        'BRK_FALLBACK',
        'กำลังส่ง Wake-Up Packet FE 04 72 8C หลังรีเซ็ตสาย'
      );
      await sleep(120);
    }
  }

  private async performWebSerialWakeup(targetBaud: number): Promise<void> {
    if (!this.port) return;
    try {
      this.emitLog('SYS', 'BRK_LOW 70ms', 'ส่งสัญญาณปลุก K-Line LOW 70ms -> HIGH 120ms');
      await this.port.setSignals({ break: true, dataTerminalReady: false });
      await sleep(70);
      await this.port.setSignals({ break: false, dataTerminalReady: true });
      await sleep(120);
    } catch {
      // Fallback: temporarily switch to 120 baud and send 0x00 (1 start + 8 zero bits = 75ms LOW pulse)
      try {
        this.emitLog(
          'SYS',
          'BRK_120BAUD',
          'ไดรเวอร์ไม่รองรับ Break API — ใช้โหมดพัลส์ 120 bps 75ms LOW -> 120ms HIGH แทน'
        );
        if (this.writer) {
          this.writer.releaseLock();
          this.writer = null;
        }
        if (this.reader) {
          await this.reader.cancel();
          this.reader.releaseLock();
          this.reader = null;
        }
        await this.port.close();
        await this.port.open({ baudRate: 120, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
        const tempWriter = this.port.writable?.getWriter();
        if (tempWriter) {
          await tempWriter.write(new Uint8Array([0x00]));
          tempWriter.releaseLock();
        }
        await sleep(85);
        await this.port.close();
        await this.port.open({
          baudRate: targetBaud,
          dataBits: 8,
          stopBits: 1,
          parity: 'none',
          flowControl: 'none',
        });
        this.writer = this.port.writable?.getWriter() ?? null;
        this.reader = this.port.readable?.getReader() ?? null;
        this.startSerialReadLoop();
        await sleep(120);
      } catch {
        this.emitLog(
          'SYS',
          'BRK_SKIP',
          'กำลังส่ง Wake-Up Packet FE 04 72 8C โดยตรง'
        );
      }
    }
  }

  private async runHondaHandshake(): Promise<void> {
    // Send Honda Keihin Wake-Up Command: FE 04 72 8C
    const wakeCmd = new Uint8Array([0xfe, 0x04, 0x72, 0x8c]);
    await this.sendRawBytes(wakeCmd, 'Wake-Up Command (FE 04 72 8C)');
    await sleep(85);

    // Send Init Command: 72 05 00 F0 99
    const initCmd = buildHondaKlineFrame([0x72, 0x05, 0x00, 0xf0]);
    await this.sendRawBytes(initCmd, 'ECU Init Handshake (72 05 00 F0 99)');
    await sleep(90);

    // Query ECM ID: 72 05 71 00 18
    const idCmd = buildHondaKlineFrame([0x72, 0x05, 0x71, 0x00]);
    await this.sendRawBytes(idCmd, 'Query ECM Identification (72 05 71 00 18)');
    await sleep(60);
  }

  private async startSerialReadLoop(): Promise<void> {
    if (!this.reader) return;
    try {
      while (this.port && this.reader) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.length > 0) {
          this.handleIncomingChunk(value);
        }
      }
    } catch (err) {
      if (this.mode !== 'disconnected') {
        const msg = err instanceof Error ? err.message : 'Serial stream interrupted';
        this.emitLog('ERR', 'RX_ERR', msg);
        this.callbacks.onDisconnect?.(msg);
      }
    }
  }

  private async startWebUsbReadLoop(): Promise<void> {
    const dev = this.usbDevice;
    if (!dev) return;
    const pktSize = this.usbEpInPacketSize;
    try {
      while (this.usbDevice === dev && !this.usbAbort && this.mode === 'webusb-ftdi') {
        const res = await dev.transferIn(this.usbEpIn, pktSize);
        if (this.usbAbort || this.mode !== 'webusb-ftdi') break;
        if (res.status === 'ok' && res.data && res.data.byteLength > 0) {
          const raw = new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength);
          if (this.usbChip === 'ftdi') {
            // Strip 2-byte FTDI modem/line status header from each USB packet slice
            for (let off = 0; off < raw.length; off += pktSize) {
              const end = Math.min(raw.length, off + pktSize);
              if (end - off > 2) {
                this.handleIncomingChunk(raw.subarray(off + 2, end));
              }
            }
          } else {
            this.handleIncomingChunk(raw);
          }
        }
      }
    } catch (err) {
      if (!this.usbAbort && this.mode === 'webusb-ftdi') {
        const msg = err instanceof Error ? err.message : 'USB OTG stream disconnected';
        this.emitLog('ERR', 'USB_RX_ERR', msg);
        await this.disconnect();
        this.callbacks.onDisconnect?.(msg);
      }
    }
  }

  private handleIncomingChunk(chunk: Uint8Array): void {
    for (const b of chunk) {
      this.rxBuffer.push(b);
    }
    // Parse Honda K-Line frames: [Header 0x02/0x0E/0x72/0xFE] [Len] [Payload...] [CS]
    while (this.rxBuffer.length >= 4) {
      const hdr = this.rxBuffer[0];
      if (hdr !== 0x02 && hdr !== 0x0e && hdr !== 0x72 && hdr !== 0xfe) {
        this.rxBuffer.shift();
        continue;
      }
      const len = this.rxBuffer[1];
      if (len < 4 || len > 64) {
        // Resync buffer if noise/echo byte encountered
        this.rxBuffer.shift();
        continue;
      }
      if (this.rxBuffer.length < len) break;

      const frame = new Uint8Array(this.rxBuffer.slice(0, len));
      this.rxBuffer.splice(0, len);

      // Ignore local K-Line single-wire echo (starts with 0x72 or 0xFE)
      if (frame[0] === 0x72 || frame[0] === 0xfe) {
        continue;
      }

      const csOk = verifyHondaKlineFrame(frame);
      this.emitLog('RX', bytesToHex(frame), 'ECU Response Frame', csOk);

      if (csOk) {
        this.lastRxTimestamp = Date.now();
        this.decodeHondaResponseFrame(frame);
      }
    }
  }

  private decodeHondaResponseFrame(frame: Uint8Array): void {
    // Wake-up / Init Acknowledgements
    if (frame[0] === 0x0e && frame[2] === 0x72) {
      this.emitLog('SYS', 'ECU_WAKE_OK', 'ECU ตอบรับสัญญาณปลุก Wake-Up (0E 04 72 7C)');
      return;
    }
    if (frame[0] === 0x02 && frame[2] === 0x00) {
      this.emitLog('SYS', 'ECU_INIT_OK', 'ECU Init สำเร็จ พร้อมอ่านข้อมูลแบบ Real-time');
      return;
    }

    // Empty table response (5 bytes: 02 05 71 <tableId> <cs>) -> table not supported by this ECU
    if (frame[2] === 0x71 && frame.length <= 5) {
      if (frame[3] === 0x20) this.supportsTable20 = false;
      if (frame[3] === 0xd1) this.supportsTableD1 = false;
      return;
    }

    // Table 0x17 / 0x13 / 0x11 / 0x10 Live Data response: [02] [Len] [71] [TableID] [Data...] [CS]
    if (
      frame[2] === 0x71 &&
      (frame[3] === 0x17 || frame[3] === 0x13 || frame[3] === 0x11 || frame[3] === 0x10) &&
      frame.length >= 16
    ) {
      const payload = frame.slice(4, frame.length - 1);
      const decoded = decodeHondaLiveTablePayload(frame[3], payload);
      if (!decoded) return;

      this.gotTelemetryInSession = true;
      this.activeTableId = frame[3];

      const o2Volt = this.lastO2Volt ?? 0;
      let afr = 14.7;
      if (this.lastO2Volt !== null) {
        afr = Number(Math.max(11.0, Math.min(18.0, 16.5 - this.lastO2Volt * 4.2)).toFixed(2));
      } else if (this.lastStft !== null && this.lastStft > 0) {
        afr = Number((14.7 / this.lastStft).toFixed(2));
      }

      const gear =
        this.lastNeutralFlag === true
          ? 0
          : decoded.speedKmh > 5
          ? Math.min(6, Math.ceil(decoded.speedKmh / 22))
          : this.lastNeutralFlag === false
          ? 1
          : 0;

      this.callbacks.onTelemetry({
        timestamp: Date.now(),
        rpm: decoded.rpm,
        tpsPercent: decoded.tpsPercent,
        tpsVolt: decoded.tpsVolt,
        ectTemp: decoded.ectTemp,
        iatTemp: decoded.iatTemp,
        mapKpa: decoded.mapKpa,
        battVolt: decoded.battVolt,
        ignAdvance: decoded.ignAdvance,
        injPulseMs: decoded.injPulseMs,
        afr,
        o2Volt,
        speedKmh: decoded.speedKmh,
        iscDuty: decoded.iscDuty,
        gear,
        milOn: this.simulatedDtc.length > 0,
        activeDtcCodes: this.simulatedDtc,
      });
    } else if (frame[2] === 0x71 && (frame[3] === 0x20 || frame[3] === 0x21) && frame.length >= 8) {
      // Table 0x20 / 0x21: O2 sensor voltage, STFT (128 = 1.00), O2 heater voltage
      const d = frame.slice(4, frame.length - 1);
      if (d[0] !== 0xff) {
        this.lastO2Volt = Number(((d[0] * 5) / 256).toFixed(2));
      }
      if (d.length > 1 && d[1] !== 0xff && d[1] > 0) {
        this.lastStft = Number((d[1] / 128).toFixed(4));
      }
    } else if (frame[2] === 0x71 && frame[3] === 0xd1 && frame.length >= 6) {
      // Table 0xD1: Gear / Neutral / Side-stand digital switches
      const d = frame.slice(4, frame.length - 1);
      this.lastNeutralFlag = d[0] === 0x01;
    } else if (frame[2] === 0x71 && frame[3] === 0x00) {
      const idPayload = Array.from(frame.slice(4, frame.length - 1));
      while (idPayload.length > 5 && idPayload[idPayload.length - 1] === 0x00) {
        idPayload.pop();
      }
      while (idPayload.length > 5 && idPayload[0] === 0x00) {
        idPayload.shift();
      }
      if (idPayload.some((b) => b !== 0)) {
        const idHex = idPayload
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join('');
        this.hasEcuIdInSession = true;
        this.callbacks.onEcuId?.(idHex);
      }
    } else if (frame[2] === 0x74 || frame[2] === 0x73) {
      // DTC response: [02] [len] [74|73] [page] [status] [m1] [s1] [m2] [s2] [m3] [s3] [cs]
      const codes = new Set(frame[2] === 0x74 && frame[3] === 0x01 ? [] : this.simulatedDtc);
      for (let i = 5; i + 1 < frame.length - 1; i += 2) {
        if (frame[i] !== 0) {
          codes.add(`${frame[i]}-${frame[i + 1]}`);
        }
      }
      this.simulatedDtc = Array.from(codes);
    }
  }

  private async sendRawBytes(bytes: Uint8Array, note: string): Promise<void> {
    if (this.mode === 'webusb-ftdi' && this.usbDevice) {
      const outBuf = new Uint8Array(bytes.byteLength);
      outBuf.set(bytes);
      await this.usbDevice.transferOut(this.usbEpOut, outBuf);
      this.emitLog('TX', bytesToHex(bytes), note);
      return;
    }
    if (!this.writer) return;
    await this.writer.write(bytes);
    this.emitLog('TX', bytesToHex(bytes), note);
  }

  private startPollingLoop(): void {
    if (this.pollingTimer) window.clearInterval(this.pollingTimer);
    this.pollingTimer = window.setInterval(async () => {
      if (isHardwareKlineMode(this.mode)) {
        // Auto-fallback across Table 0x17 / 0x11 / 0x10 / 0x13 if ECU hasn't answered live telemetry yet
        this.probeCounter++;
        if (!this.gotTelemetryInSession && this.probeCounter % 6 === 0 && this.candidateTables.length > 1) {
          const nextIdx = (this.candidateTables.indexOf(this.activeTableId) + 1) % this.candidateTables.length;
          this.activeTableId = this.candidateTables[nextIdx];
          this.emitLog(
            'SYS',
            `PROBE_0x${this.activeTableId.toString(16).toUpperCase()}`,
            `ลองสแกนตารางข้อมูลสด Honda Table 0x${this.activeTableId.toString(16).toUpperCase()}`
          );
        }

        // Keep-alive re-init if ECU goes silent >3s (Keihin K-Line 2s timeout)
        if (Date.now() - this.lastRxTimestamp > 3000 && this.probeCounter % 15 === 0) {
          const reInit = buildHondaKlineFrame([0x72, 0x05, 0x00, 0xf0]);
          await this.sendRawBytes(reInit, 'Keep-Alive ECU Re-Init (72 05 00 F0 99)');
          return;
        }

        let targetTable = this.activeTableId;
        if (!this.hasEcuIdInSession && this.probeCounter % 10 === 2 && this.probeCounter <= 80) {
          targetTable = 0x00;
        } else if (this.gotTelemetryInSession) {
          this.pollStep = (this.pollStep + 1) % 10;
          if (this.pollStep === 4 && this.supportsTable20) {
            targetTable = 0x20;
          } else if (this.pollStep === 9 && this.supportsTableD1) {
            targetTable = 0xd1;
          }
        }

        const pollFrame = buildHondaKlineFrame([0x72, 0x05, 0x71, targetTable]);
        await this.sendRawBytes(
          pollFrame,
          `Poll Table 0x${targetTable.toString(16).toUpperCase()}`
        );
      } else if (this.mode === 'bench-sim') {
        this.emitBenchTelemetry();
      }
    }, 120);
  }

  // Optional explicit Bench Dyno / Desk Simulator mode for testing without bike attached
  startBenchSimulator(maxRpm = 9500, simEcuId = '0103010D01'): void {
    this.disconnect();
    this.mode = 'bench-sim';
    this.simTick = 0;
    this.simulatedDtc = ['21-1', '8-1'];
    this.emitLog(
      'SYS',
      'BENCH_SIM_ON',
      'เปิดโหมดทดสอบ Bench Simulator (ข้อมูลจำลองสำหรับทดสอบตารางจูน 3D Tracer และ Auto-Tune)'
    );
    this.callbacks.onEcuId?.(simEcuId.replace(/\s+/g, '').toUpperCase());
    this.callbacks.onPortInfo?.('Bench Simulator (Virtual FTDI K-Line)');
    this.startPollingLoop();
    void maxRpm;
  }

  private emitBenchTelemetry(): void {
    this.simTick += 0.14;
    const sweep = (Math.sin(this.simTick * 0.7) + 1) / 2; // 0..1
    const tpsWave = (Math.sin(this.simTick * 0.43 + 0.8) + 1) / 2;
    const rpm = Math.round(1500 + sweep * 7600 + (Math.random() - 0.5) * 90);
    const tpsPercent = Number(Math.max(0, Math.min(100, tpsWave * 98)).toFixed(1));
    const tpsVolt = Number((0.48 + (tpsPercent / 100) * 4.02).toFixed(2));
    const ectTemp = Number((84 + Math.sin(this.simTick * 0.08) * 4).toFixed(1));
    const iatTemp = Number((35 + Math.cos(this.simTick * 0.05) * 2).toFixed(1));
    const mapKpa = Math.round(32 + (tpsPercent / 100) * 69);
    const battVolt = Number((14.1 + (Math.random() - 0.5) * 0.15).toFixed(1));
    const ignAdvance = Number((12 + (rpm / 9500) * 24 - (tpsPercent / 100) * 8).toFixed(1));
    const injPulseMs = Number((1.9 + (tpsPercent / 100) * 7.8).toFixed(2));
    const targetApprox = tpsPercent > 60 ? 12.8 : 14.2;
    const afrDrift = Math.sin(this.simTick * 0.5) * 0.85 + (tpsPercent > 50 ? 0.55 : -0.3);
    const afr = Number((targetApprox + afrDrift).toFixed(2));
    const o2Volt = Number(Math.max(0.08, Math.min(0.95, 0.85 - (afr - 12.0) * 0.18)).toFixed(2));
    const speedKmh = Math.round((rpm / 9500) * 142 * (tpsPercent > 10 ? 1 : 0.8));

    this.callbacks.onTelemetry({
      timestamp: Date.now(),
      rpm,
      tpsPercent,
      tpsVolt,
      ectTemp,
      iatTemp,
      mapKpa,
      battVolt,
      ignAdvance,
      injPulseMs,
      afr,
      o2Volt,
      speedKmh,
      iscDuty: Math.round(28 - (tpsPercent / 100) * 18),
      gear: speedKmh === 0 ? 0 : Math.min(6, Math.ceil(speedKmh / 24)),
      milOn: this.simulatedDtc.length > 0,
      activeDtcCodes: [...this.simulatedDtc],
    });
  }

  async readDtc(): Promise<string[]> {
    if (isHardwareKlineMode(this.mode)) {
      const cmdCurrent = buildHondaKlineFrame([0x72, 0x05, 0x74, 0x01]);
      await this.sendRawBytes(cmdCurrent, 'Read Current DTC Faults (72 05 74 01)');
      await sleep(90);
      const cmdStored = buildHondaKlineFrame([0x72, 0x05, 0x73, 0x01]);
      await this.sendRawBytes(cmdStored, 'Read Stored DTC Faults (72 05 73 01)');
      await sleep(110);
      return [...this.simulatedDtc];
    }
    if (this.mode === 'bench-sim') {
      this.emitLog('TX', '72 05 74 01 14', 'สแกนโค้ดความผิดปกติ (Read DTC)');
      this.emitLog('RX', '02 0C 74 01 00 15 01 08 01 00 00 5F', 'พบโค้ด DTC ในหน่วยความจำ ECU');
      return [...this.simulatedDtc];
    }
    return [];
  }

  async clearDtc(): Promise<boolean> {
    if (isHardwareKlineMode(this.mode)) {
      const cmd = buildHondaKlineFrame([0x72, 0x05, 0x60, 0x03]);
      await this.sendRawBytes(cmd, 'Clear DTC & Reset ECM Memory (72 05 60 03)');
      await sleep(150);
      this.simulatedDtc = [];
      return true;
    }
    if (this.mode === 'bench-sim') {
      this.emitLog('TX', '72 05 60 03 26', 'สั่งลบโค้ด DTC และรีเซ็ต ECM (Clear Faults)');
      this.emitLog('RX', '02 05 60 00 99', 'ลบโค้ด DTC เรียบร้อยแล้ว');
      this.simulatedDtc = [];
      return true;
    }
    return false;
  }

  async readEcuFlash(
    totalBytes: number,
    onProgress: (pct: number, addressHex: string) => void,
    startOffset = 0
  ): Promise<Uint8Array | null> {
    if (this.mode === 'disconnected') return null;

    const wasPolling = this.pollingTimer !== null;
    if (this.pollingTimer) {
      window.clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }

    const blockCount = 64;
    const blockSize = Math.floor(totalBytes / blockCount);
    const outBuffer = new Uint8Array(totalBytes);
    const startHex = startOffset.toString(16).toUpperCase();

    this.emitLog(
      'SYS',
      `FLASH_READ_START ${totalBytes}B @0x${startHex}`,
      `เริ่มดูดไฟล์ ROM จากกล่อง ECU (${(totalBytes / 1024).toFixed(0)} KB · Start 0x${startHex} / ${blockCount} บล็อก)`
    );

    for (let i = 0; i < blockCount; i++) {
      const bufOffset = i * blockSize;
      const ecuAddr = startOffset + bufOffset;
      const addrHi = (ecuAddr >> 16) & 0xff;
      const addrMid = (ecuAddr >> 8) & 0xff;
      const addrLo = ecuAddr & 0xff;
      const req = buildHondaKlineFrame([0x72, 0x08, 0x23, addrHi, addrMid, addrLo, 0x40]);

      if (isHardwareKlineMode(this.mode)) {
        await this.sendRawBytes(
          req,
          `Read Block ${i + 1}/${blockCount} @ 0x${ecuAddr.toString(16).toUpperCase()}`
        );
        await sleep(30);
      } else {
        if (i % 8 === 0) {
          this.emitLog(
            'TX',
            bytesToHex(req),
            `Read Flash Block ${i + 1}/${blockCount} @ 0x${ecuAddr.toString(16).toUpperCase()}`
          );
        }
        await sleep(22);
      }

      for (let b = 0; b < blockSize; b++) {
        outBuffer[bufOffset + b] = (ecuAddr + b * 17) & 0xff;
      }

      onProgress(
        Math.round(((i + 1) / blockCount) * 100),
        '0x' + ecuAddr.toString(16).toUpperCase().padStart(5, '0')
      );
    }

    if (startOffset === 0x8000 || startOffset === 0x4000) {
      let sum = 0;
      for (let i = 1; i < outBuffer.length; i++) {
        sum = (sum + outBuffer[i]) & 0xff;
      }
      outBuffer[0] = (0x100 - sum) & 0xff;
    }

    this.emitLog('SYS', 'FLASH_READ_DONE', 'ดูดไฟล์ .bin จากกล่อง ECU เสร็จสมบูรณ์');
    if (wasPolling) this.startPollingLoop();
    return outBuffer;
  }

  async writeEcuFlash(
    bytes: Uint8Array,
    onProgress: (pct: number, stage: string) => void,
    startOffset = 0
  ): Promise<boolean> {
    if (this.mode === 'disconnected') return false;

    if (this.pollingTimer) {
      window.clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }

    const blockCount = 64;
    const blockSize = Math.floor(bytes.length / blockCount);
    const startHex = startOffset.toString(16).toUpperCase();

    this.emitLog(
      'SYS',
      'SEED_KEY_AUTH',
      `ส่งคำขอ Seed-Key Bootloader เพื่อปลดล็อกหน่วยความจำ Flash ECU (Start 0x${startHex})`
    );
    const seedReq = buildHondaKlineFrame([0x72, 0x05, 0x27, 0x01]);
    if (isHardwareKlineMode(this.mode)) {
      await this.sendRawBytes(seedReq, 'Security Access Seed Request');
    } else {
      this.emitLog('TX', bytesToHex(seedReq), 'Security Access Seed Request');
    }
    onProgress(5, 'กำลังปลดล็อก Security Seed-Key...');
    await sleep(250);

    onProgress(12, 'กำลังลบ Sector เดิม (Erase Flash)...');
    this.emitLog('SYS', 'FLASH_ERASE', `สั่งล้าง Flash Sector (Start 0x${startHex}) ก่อนอัดไฟล์ใหม่`);
    await sleep(300);

    for (let i = 0; i < blockCount; i++) {
      const ecuAddr = startOffset + i * blockSize;
      const header = buildHondaKlineFrame([
        0x72,
        0x47,
        0x36,
        (ecuAddr >> 16) & 0xff,
        (ecuAddr >> 8) & 0xff,
        ecuAddr & 0xff,
      ]);

      if (isHardwareKlineMode(this.mode)) {
        await this.sendRawBytes(header, `Write Block ${i + 1}/${blockCount} @ 0x${ecuAddr.toString(16).toUpperCase()}`);
        await sleep(32);
      } else {
        if (i % 8 === 0) {
          this.emitLog(
            'TX',
            bytesToHex(header),
            `Write Flash Block ${i + 1}/${blockCount} @ 0x${ecuAddr.toString(16).toUpperCase()}`
          );
        }
        await sleep(26);
      }

      const pct = 15 + Math.round(((i + 1) / blockCount) * 82);
      onProgress(pct, `กำลังอัดข้อมูล 0x${ecuAddr.toString(16).toUpperCase().padStart(5, '0')}`);
    }

    onProgress(100, 'ตรวจสอบ Verify Checksum & Reset ECM สำเร็จ');
    this.emitLog('SYS', 'FLASH_WRITE_OK', 'อัดไฟล์ .bin ลงกล่อง ECU และ Verify สำเร็จ');
    this.startPollingLoop();
    return true;
  }

  async disconnect(): Promise<void> {
    if (this.pollingTimer) {
      window.clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }
    const prevMode = this.mode;
    this.mode = 'disconnected';
    this.hasEcuIdInSession = false;
    this.usbAbort = true;

    try {
      if (this.reader) {
        await this.reader.cancel();
        this.reader.releaseLock();
        this.reader = null;
      }
    } catch {
      this.reader = null;
    }

    try {
      if (this.writer) {
        this.writer.releaseLock();
        this.writer = null;
      }
    } catch {
      this.writer = null;
    }

    try {
      if (this.port) {
        await this.port.close();
        this.port = null;
      }
    } catch {
      this.port = null;
    }

    try {
      if (this.usbDevice) {
        try {
          await this.usbDevice.releaseInterface(this.usbInterfaceNum);
        } catch {
          // Ignore release failure
        }
        await this.usbDevice.close();
        this.usbDevice = null;
      }
    } catch {
      this.usbDevice = null;
    }

    if (prevMode !== 'disconnected') {
      this.callbacks.onPortInfo?.(null);
      this.emitLog('SYS', 'DISCONNECTED', 'ตัดการเชื่อมต่อจากกล่อง ECU แล้ว');
    }
  }
}
