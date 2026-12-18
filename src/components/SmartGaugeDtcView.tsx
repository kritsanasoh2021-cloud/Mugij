import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Gauge,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { lookupDtcDefinition } from '../engine/hondaDtcCodes';
import { ConnectionMode, EcuProject, LiveTelemetryFrame } from '../types/ecu';

interface SmartGaugeDtcViewProps {
  project: EcuProject | null;
  telemetry: LiveTelemetryFrame | null;
  history: LiveTelemetryFrame[];
  connectionMode: ConnectionMode;
  dtcCodes: string[];
  onReadDtc: () => void;
  onClearDtc: () => void;
  onConnectWebSerial: () => void;
  onStartBenchSim: () => void;
}

type SmartGaugePanelMode = 'gauge' | 'telemetry';

interface GaugeStyleMeta {
  id: 'f1d-ramp' | 'analog-pod' | 'track-peak';
  shortLabel: string;
  fullLabel: string;
}

const GAUGE_STYLES: GaugeStyleMeta[] = [
  { id: 'f1d-ramp', shortLabel: 'F1D แท่ง', fullLabel: 'F1D Ramp HUD' },
  { id: 'analog-pod', shortLabel: 'เข็มคู่', fullLabel: 'Analog Racing Pod' },
  { id: 'track-peak', shortLabel: 'Track Pro', fullLabel: 'Track & Peak Hold' },
];

interface PeakHoldStats {
  maxRpm: number;
  maxSpeed: number;
  maxTps: number;
  maxEct: number;
  maxInj: number;
  maxIgn: number;
  minAfr: number | null;
  maxAfr: number | null;
}

const INITIAL_PEAKS: PeakHoldStats = {
  maxRpm: 0,
  maxSpeed: 0,
  maxTps: 0,
  maxEct: 0,
  maxInj: 0,
  maxIgn: 0,
  minAfr: null,
  maxAfr: null,
};

export const SmartGaugeDtcView: React.FC<SmartGaugeDtcViewProps> = ({
  project,
  telemetry,
  history,
  connectionMode,
  dtcCodes,
  onReadDtc,
  onClearDtc,
  onConnectWebSerial,
  onStartBenchSim,
}) => {
  const [panelMode, setPanelMode] = useState<SmartGaugePanelMode>('gauge');
  const [gaugeStyleIdx, setGaugeStyleIdx] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('honda_smart_gauge_style');
      if (saved !== null) {
        const parsed = parseInt(saved, 10);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed < GAUGE_STYLES.length) {
          return parsed;
        }
      }
    } catch {
      // ignore storage failure
    }
    return 0;
  });
  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const [isDraggingSwipe, setIsDraggingSwipe] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState(false);
  const [dtcDrawerOpen, setDtcDrawerOpen] = useState(false);
  const [peaks, setPeaks] = useState<PeakHoldStats>(INITIAL_PEAKS);

  const dtcMenuRef = useRef<HTMLDivElement>(null);
  const swipeAreaRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{
    x: number;
    y: number;
    pointerId: number;
    rotation: 'none' | 'cw90' | 'ccw90';
  } | null>(null);

  const selectGaugeStyle = (nextIdx: number) => {
    const wrapped = ((nextIdx % GAUGE_STYLES.length) + GAUGE_STYLES.length) % GAUGE_STYLES.length;
    setGaugeStyleIdx(wrapped);
    try {
      localStorage.setItem('honda_smart_gauge_style', String(wrapped));
    } catch {
      // ignore storage failure
    }
  };

  useEffect(() => {
    if (!telemetry) return;
    setPeaks((prev) => ({
      maxRpm: Math.max(prev.maxRpm, telemetry.rpm),
      maxSpeed: Math.max(prev.maxSpeed, telemetry.speedKmh),
      maxTps: Math.max(prev.maxTps, telemetry.tpsPercent),
      maxEct: Math.max(prev.maxEct, telemetry.ectTemp),
      maxInj: Math.max(prev.maxInj, telemetry.injPulseMs),
      maxIgn: Math.max(prev.maxIgn, telemetry.ignAdvance),
      minAfr: prev.minAfr === null ? telemetry.afr : Math.min(prev.minAfr, telemetry.afr),
      maxAfr: prev.maxAfr === null ? telemetry.afr : Math.max(prev.maxAfr, telemetry.afr),
    }));
  }, [telemetry]);

  const maxRpm = useMemo(() => {
    if (!project) return 11000;
    for (const tbl of project.xdf.tables) {
      if (tbl.xAxis.units.toLowerCase().includes('rpm') && tbl.xAxis.labels.length > 0) {
        return Math.max(10000, ...tbl.xAxis.labels);
      }
      if (tbl.yAxis.units.toLowerCase().includes('rpm') && tbl.yAxis.labels.length > 0) {
        return Math.max(10000, ...tbl.yAxis.labels);
      }
    }
    return 11000;
  }, [project]);

  const [shiftLightRpm, setShiftLightRpm] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('honda_shift_light_rpm');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (Number.isFinite(parsed) && parsed >= 3000) return parsed;
      }
    } catch {
      // ignore storage failure
    }
    return 8500;
  });

  const updateShiftLightRpm = (next: number) => {
    const clamped = Math.max(3000, Math.min(maxRpm, Math.round(next / 100) * 100));
    setShiftLightRpm(clamped);
    try {
      localStorage.setItem('honda_shift_light_rpm', String(clamped));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (dtcMenuRef.current && !dtcMenuRef.current.contains(e.target as Node)) {
        setDtcDrawerOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  const exportCsvDatalog = () => {
    if (history.length === 0) return;
    const headers = [
      'Timestamp',
      'RPM',
      'TPS_%',
      'TPS_V',
      'MAP_kPa',
      'ECT_C',
      'IAT_C',
      'IgnAdv_Deg',
      'InjPulse_ms',
      'AFR',
      'O2_V',
      'Batt_V',
      'Speed_kmh',
      'ISC_Duty_%',
    ];
    const rows = history.map((f) =>
      [
        new Date(f.timestamp).toISOString(),
        f.rpm,
        f.tpsPercent,
        f.tpsVolt,
        f.mapKpa,
        f.ectTemp,
        f.iatTemp,
        f.ignAdvance,
        f.injPulseMs,
        f.afr,
        f.o2Volt,
        f.battVolt,
        f.speedKmh,
        f.iscDuty,
      ].join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `honda_datalog_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getLocalSwipeDelta = (
    clientX: number,
    clientY: number,
    start: { x: number; y: number; rotation: 'none' | 'cw90' | 'ccw90' }
  ) => {
    const rawDx = clientX - start.x;
    const rawDy = clientY - start.y;
    if (start.rotation === 'cw90') {
      return { dx: rawDy, dy: -rawDx };
    }
    if (start.rotation === 'ccw90') {
      return { dx: -rawDy, dy: rawDx };
    }
    return { dx: rawDx, dy: rawDy };
  };

  const handleSwipePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panelMode !== 'gauge') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a, label')) return;

    const el = swipeAreaRef.current;
    const rotatedStage = el?.closest(
      '.mobile-orientation-stage--landscape-rotated, .mobile-orientation-stage--portrait-rotated'
    );
    const rotation: 'none' | 'cw90' | 'ccw90' = rotatedStage?.classList.contains(
      'mobile-orientation-stage--landscape-rotated'
    )
      ? 'cw90'
      : rotatedStage?.classList.contains('mobile-orientation-stage--portrait-rotated')
      ? 'ccw90'
      : 'none';

    swipeStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      pointerId: e.pointerId,
      rotation,
    };
    setIsDraggingSwipe(true);
  };

  const handleSwipePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const { dx, dy } = getLocalSwipeDelta(e.clientX, e.clientY, start);
    if (Math.abs(dx) > 6 && Math.abs(dx) >= Math.abs(dy) * 0.9) {
      const clamped = Math.max(-120, Math.min(120, dx * 0.45));
      setDragOffsetPx(clamped);
    }
  };

  const finishSwipe = (clientX: number, clientY: number, pointerId: number) => {
    const start = swipeStartRef.current;
    if (!start || start.pointerId !== pointerId) return;
    const { dx, dy } = getLocalSwipeDelta(clientX, clientY, start);
    swipeStartRef.current = null;
    setIsDraggingSwipe(false);
    setDragOffsetPx(0);

    if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.05) {
      if (dx > 0) {
        // Swipe right -> switch to another Smart Gauge style
        selectGaugeStyle(gaugeStyleIdx + 1);
      } else {
        // Swipe left -> switch to previous Smart Gauge style
        selectGaugeStyle(gaugeStyleIdx - 1);
      }
    }
  };

  const handleSwipePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    finishSwipe(e.clientX, e.clientY, e.pointerId);
  };

  const handleSwipePointerCancel = () => {
    swipeStartRef.current = null;
    setIsDraggingSwipe(false);
    setDragOffsetPx(0);
  };

  const rpm = telemetry?.rpm ?? 0;
  const activeStyle = GAUGE_STYLES[gaugeStyleIdx];

  return (
    <div className="h-full w-full p-1.5 flex flex-col overflow-hidden">
      {/* Unified Single-Container Smart Gauge / Live Waveform Workspace */}
      <section className="flex-1 min-h-0 bg-[#05070C] border border-cyan-500/50 rounded-xl flex flex-col overflow-hidden relative">
        {/* Compact Merged Top Toolbar inside Gauge Card: View Switch, Gauge Style Switcher, Shift Light, & DTC Scanner */}
        <div className="px-2 py-1 border-b border-blue-900/50 bg-[#090D17] flex items-center justify-between gap-1.5 shrink-0 relative z-30">
          {/* Left + Center Scrollable Strip */}
          <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {/* Panel Mode: Gauge vs Live Graph */}
            <div className="flex items-center gap-0.5 bg-[#05070C] p-0.5 rounded border border-[#242B3B] shrink-0">
              <button
                type="button"
                onClick={() => setPanelMode('gauge')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                  panelMode === 'gauge'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Gauge className="w-3 h-3" />
                <span>เกจ</span>
              </button>
              <button
                type="button"
                onClick={() => setPanelMode('telemetry')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                  panelMode === 'telemetry'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Activity className="w-3 h-3" />
                <span>กราฟ</span>
              </button>
            </div>

            {/* Smart Gauge 3-Format Quick Switcher + Swipe Hint */}
            {panelMode === 'gauge' && (
              <div
                className="flex items-center gap-0.5 bg-[#05070C] p-0.5 rounded border border-[#242B3B] shrink-0"
                title="ปัดซ้าย/ขวาบนหน้าจอเกจ หรือกดเลือกเพื่อสลับรูปแบบเกจ 3 แบบ"
              >
                <button
                  type="button"
                  onClick={() => selectGaugeStyle(gaugeStyleIdx - 1)}
                  className="px-1 py-0.5 rounded text-slate-400 hover:text-white hover:bg-[#171C28] cursor-pointer"
                  aria-label="รูปแบบเกจก่อนหน้า"
                >
                  <ChevronLeft className="w-3 h-3" />
                </button>
                {GAUGE_STYLES.map((style, idx) => (
                  <button
                    key={style.id}
                    type="button"
                    onClick={() => selectGaugeStyle(idx)}
                    className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                      gaugeStyleIdx === idx
                        ? 'bg-[#1D283D] text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-200 border border-transparent'
                    }`}
                  >
                    {idx + 1}. {style.shortLabel}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => selectGaugeStyle(gaugeStyleIdx + 1)}
                  className="px-1 py-0.5 rounded text-slate-400 hover:text-white hover:bg-[#171C28] cursor-pointer"
                  aria-label="รูปแบบเกจถัดไป"
                >
                  <ChevronRight className="w-3 h-3" />
                </button>
              </div>
            )}

            {/* Recording & CSV */}
            <button
              type="button"
              onClick={() => setIsRecording((v) => !v)}
              className={`h-6 px-2 rounded text-[10.5px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                isRecording
                  ? 'bg-rose-600 text-white'
                  : 'bg-[#151B28] hover:bg-[#1F283A] text-slate-200'
              }`}
            >
              {isRecording ? 'กำลังบันทึก' : 'บันทึก'}
            </button>

            <button
              type="button"
              onClick={exportCsvDatalog}
              disabled={history.length === 0}
              className="h-6 px-1.5 rounded bg-[#151B28] hover:bg-[#1F283A] disabled:opacity-40 text-[10.5px] text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
              title="ส่งออก CSV Datalog"
            >
              <Download className="w-3 h-3" />
              <span>CSV ({history.length})</span>
            </button>

            {/* Compact 14-LED Dynamic Shift Light Strip + Shift RPM Stepper */}
            {panelMode === 'gauge' && (
              <div className="flex items-center gap-1.5 pl-1.5 border-l border-[#242B3B] shrink-0">
                <div className="flex items-center gap-1" aria-label="ไฟเตือน Shift Light">
                  {Array.from({ length: 14 }).map((_, idx) => {
                    const shiftRatio = rpm / Math.max(3000, shiftLightRpm);
                    const shiftTriggered = rpm >= shiftLightRpm && rpm > 0;
                    const threshold = (idx + 1) / 14;
                    const lit = shiftTriggered || shiftRatio >= threshold;
                    const ledColor = shiftTriggered
                      ? 'bg-rose-500 shadow-[0_0_8px_#E11D48] animate-pulse'
                      : idx < 6
                      ? lit
                        ? 'bg-lime-400 shadow-[0_0_6px_#A3E635]'
                        : 'bg-[#192132]'
                      : idx < 10
                      ? lit
                        ? 'bg-amber-400 shadow-[0_0_6px_#F59E0B]'
                        : 'bg-[#192132]'
                      : lit
                      ? 'bg-rose-500 shadow-[0_0_8px_#E11D48]'
                      : 'bg-[#261A22]';
                    return (
                      <span
                        key={idx}
                        className={`w-2.5 h-2 rounded-full transition-colors ${ledColor}`}
                      />
                    );
                  })}
                </div>

                <div className="flex items-center gap-0.5 bg-[#050811] border border-blue-900/60 rounded px-1 py-0.5 text-[10.5px] font-mono-tabular">
                  <span className="text-slate-400">SL:</span>
                  <button
                    type="button"
                    onClick={() => updateShiftLightRpm(shiftLightRpm - 200)}
                    className="w-4 h-4 rounded bg-[#141D2F] hover:bg-[#1E2B45] text-cyan-300 font-bold cursor-pointer leading-none"
                    title="ลดรอบเตือน Shift Light"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    step={100}
                    min={3000}
                    max={maxRpm}
                    value={shiftLightRpm}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10);
                      if (Number.isFinite(v)) updateShiftLightRpm(v);
                    }}
                    className="w-11 bg-transparent text-center font-bold text-amber-300 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => updateShiftLightRpm(shiftLightRpm + 200)}
                    className="w-4 h-4 rounded bg-[#141D2F] hover:bg-[#1E2B45] text-cyan-300 font-bold cursor-pointer leading-none"
                    title="เพิ่มรอบเตือน Shift Light"
                  >
                    +
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right: Connection / DTC Scanner Controls + ECM Status */}
          <aside className="flex items-center gap-1 shrink-0 relative" ref={dtcMenuRef}>
            {connectionMode === 'disconnected' && (
              <>
                <button
                  type="button"
                  onClick={onConnectWebSerial}
                  className="h-6 px-2 rounded bg-rose-600 hover:bg-rose-500 text-[10.5px] font-semibold text-white cursor-pointer whitespace-nowrap"
                >
                  ต่อสาย
                </button>
                <button
                  type="button"
                  onClick={onStartBenchSim}
                  className="h-6 px-2 rounded bg-[#171E2E] hover:bg-[#232D42] text-[10.5px] text-slate-200 cursor-pointer whitespace-nowrap"
                >
                  Bench
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onReadDtc}
              disabled={connectionMode === 'disconnected'}
              className="h-6 px-2 rounded bg-[#161E2E] hover:bg-[#202B42] disabled:opacity-40 text-[10.5px] font-semibold text-cyan-300 flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <RefreshCw className="w-3 h-3" />
              <span>สแกน</span>
            </button>

            <button
              type="button"
              onClick={onClearDtc}
              disabled={connectionMode === 'disconnected'}
              className="h-6 px-2 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-[10.5px] font-semibold text-white flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" />
              <span>ลบ</span>
            </button>

            <button
              type="button"
              onClick={() => setDtcDrawerOpen((v) => !v)}
              className={`h-6 px-2 rounded border text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                dtcCodes.length > 0
                  ? 'bg-amber-950/50 border-amber-500/60 text-amber-300'
                  : 'bg-[#151B28] border-[#2C364C] text-emerald-300 hover:bg-[#1F2739]'
              }`}
              title="ดูรายละเอียดรหัสความผิดปกติ DTC"
            >
              {dtcCodes.length > 0 ? (
                <AlertTriangle className="w-3 h-3 text-amber-400" />
              ) : (
                <CheckCircle2 className="w-3 h-3 text-emerald-400" />
              )}
              <span className="font-mono-tabular">DTC {dtcCodes.length}</span>
              <ChevronDown
                className={`w-3 h-3 transition-transform ${
                  dtcDrawerOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <span
              className={`hidden sm:inline text-[10.5px] font-mono-tabular font-bold whitespace-nowrap pl-1 ${
                telemetry?.milOn || dtcCodes.length > 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {telemetry?.milOn || dtcCodes.length > 0 ? 'MIL ON' : 'ECM OK'}
            </span>

            {/* DTC Details Popover Drawer anchored under Top Bar */}
            {dtcDrawerOpen && (
              <div className="absolute top-8 right-0 w-[420px] max-w-[92vw] max-h-[75vh] bg-[#11151E] border border-[#2C364C] rounded-lg shadow-2xl flex flex-col overflow-hidden z-50">
                <div className="p-2.5 border-b border-[#242B3B] bg-[#0D1018] flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-white">
                      ตรวจสอบ & ลบโค้ดผิดปกติ (Honda PGM-FI DTC)
                    </div>
                    <div className="text-[10px] text-slate-400">
                      อ่านรหัสไฟเครื่องยนต์ผ่านสาย K-Line
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDtcDrawerOpen(false)}
                    className="text-[11px] text-slate-400 hover:text-white px-2 py-0.5 rounded bg-[#171C28] cursor-pointer"
                  >
                    ปิด
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5">
                  {connectionMode === 'disconnected' ? (
                    <div className="p-4 text-center text-xs text-slate-400">
                      เชื่อมต่อสาย K-Line หรือเปิดโหมดจำลองเพื่อสแกนและลบโค้ด DTC ของกล่อง ECU
                    </div>
                  ) : dtcCodes.length === 0 ? (
                    <div className="p-4 rounded-lg bg-emerald-950/20 border border-emerald-700/40 text-center">
                      <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto mb-1.5" />
                      <div className="text-xs font-bold text-emerald-300">
                        ไม่พบรหัสความผิดปกติ (0 DTC)
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1">
                        ระบบเซ็นเซอร์และหัวฉีด Honda PGM-FI ทำงานปกติ
                      </p>
                    </div>
                  ) : (
                    dtcCodes.map((code) => {
                      const info = lookupDtcDefinition(code);
                      return (
                        <div
                          key={code}
                          className="p-3 rounded-lg bg-[#141925] border border-amber-500/40"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-amber-400 font-bold text-xs">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              <span>
                                DTC {info.code} ({info.obdCode})
                              </span>
                            </div>
                            <span className="text-[10px] font-mono-tabular text-slate-400">
                              {info.milBlink}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-white mt-1.5">
                            {info.titleTh}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{info.titleEn}</div>
                          <p className="text-[11px] text-slate-300 mt-1.5 leading-snug">
                            <strong className="text-slate-200">สาเหตุ:</strong> {info.causeTh}
                          </p>
                          <p className="text-[11px] text-cyan-300/90 mt-1 leading-snug">
                            <strong>แนวทางแก้ไข:</strong> {info.fixHintTh}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </aside>
        </div>

        {/* Main Workspace Body */}
        {panelMode === 'gauge' ? (
          <div
            ref={swipeAreaRef}
            onPointerDown={handleSwipePointerDown}
            onPointerMove={handleSwipePointerMove}
            onPointerUp={handleSwipePointerUp}
            onPointerCancel={handleSwipePointerCancel}
            style={{
              touchAction: 'pan-y',
              transform: dragOffsetPx !== 0 ? `translateX(${dragOffsetPx}px)` : undefined,
              transition: isDraggingSwipe
                ? 'none'
                : 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
            className="flex-1 min-h-0 p-2 flex flex-col gap-1.5 overflow-hidden select-none cursor-grab active:cursor-grabbing"
          >
            {/* Active Smart Gauge Face (1 of 3 Swipeable Formats) */}
            {gaugeStyleIdx === 0 && (
              <F1dRampGaugeFace
                project={project}
                telemetry={telemetry}
                history={history}
                maxRpm={maxRpm}
                shiftLightRpm={shiftLightRpm}
              />
            )}

            {gaugeStyleIdx === 1 && (
              <DualAnalogPodGaugeFace
                project={project}
                telemetry={telemetry}
                maxRpm={maxRpm}
                shiftLightRpm={shiftLightRpm}
              />
            )}

            {gaugeStyleIdx === 2 && (
              <TrackPeakProGaugeFace
                project={project}
                telemetry={telemetry}
                history={history}
                peaks={peaks}
                onResetPeaks={() => setPeaks(INITIAL_PEAKS)}
                maxRpm={maxRpm}
                shiftLightRpm={shiftLightRpm}
              />
            )}

            {/* Slim Bottom HUD Strip + Interactive Page Dots / Swipe Prompt */}
            <div className="px-2.5 py-0.5 rounded bg-[#080D18] border border-blue-900/40 flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular text-slate-400 shrink-0">
              <span className="truncate">
                {project?.modelName || 'HONDA PGM-FI'} ·{' '}
                <strong className="text-cyan-300">{project?.ecmPartNumber || 'K-LINE'}</strong>
              </span>

              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden md:inline text-slate-400">
                  ปัดขวา/ซ้ายเพื่อเปลี่ยนแบบเกจ ({gaugeStyleIdx + 1}/3 · {activeStyle.fullLabel})
                </span>
                <div className="flex items-center gap-1.5">
                  {GAUGE_STYLES.map((style, idx) => (
                    <button
                      key={style.id}
                      type="button"
                      onClick={() => selectGaugeStyle(idx)}
                      aria-label={`เลือกเกจ ${style.fullLabel}`}
                      title={style.fullLabel}
                      className={`h-2 rounded-full transition-all cursor-pointer ${
                        gaugeStyleIdx === idx
                          ? 'w-5 bg-cyan-400'
                          : 'w-2 bg-slate-600 hover:bg-slate-400'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <span className="shrink-0">
                <strong
                  className={
                    connectionMode === 'disconnected' ? 'text-amber-300' : 'text-emerald-400'
                  }
                >
                  {connectionMode === 'disconnected'
                    ? 'OFFLINE'
                    : connectionMode === 'bench-sim'
                    ? 'BENCH SIM'
                    : 'LIVE K-LINE'}
                </strong>
              </span>
            </div>
          </div>
        ) : (
          /* Full-Screen Real-Time Multi-Channel Telemetry Waveform */
          <div className="flex-1 p-2.5 flex flex-col min-h-0 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 shrink-0">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="font-bold text-white">
                  กราฟสัญญาณเรียลไทม์เต็มหน้า (Live Multi-Channel Telemetry)
                </span>
                <span className="text-[11px] font-mono-tabular text-cyan-400">
                  ● RPM: {telemetry ? telemetry.rpm.toLocaleString() : '--'}
                </span>
                <span className="text-[11px] font-mono-tabular text-amber-400">
                  ● TPS: {telemetry ? telemetry.tpsPercent.toFixed(1) : '--'}%
                </span>
                <span className="text-[11px] font-mono-tabular text-emerald-400">
                  ● AFR: {telemetry ? telemetry.afr.toFixed(2) : '--'}
                </span>
                <span className="text-[11px] font-mono-tabular text-rose-400">
                  ● องศาไฟ: {telemetry ? telemetry.ignAdvance.toFixed(1) : '--'}°
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-300">
                  ● Inj: {telemetry ? telemetry.injPulseMs.toFixed(2) : '--'} ms · ECT:{' '}
                  {telemetry ? telemetry.ectTemp.toFixed(0) : '--'}°C
                </span>
              </div>
            </div>

            <div className="flex-1 min-h-0 bg-[#090C12] border border-[#1E2535] rounded p-2">
              <LiveWaveformSvg history={history} maxRpm={maxRpm} />
            </div>
          </div>
        )}
      </section>
    </div>
  );
};

/* ============================================================================
 * STYLE 1: F1D Ramp HUD (Original Horizontal Ramp Tachometer + 12 Sensors)
 * ========================================================================== */
const F1dRampGaugeFace: React.FC<{
  project: EcuProject | null;
  telemetry: LiveTelemetryFrame | null;
  history: LiveTelemetryFrame[];
  maxRpm: number;
  shiftLightRpm: number;
}> = ({ project, telemetry, history, maxRpm, shiftLightRpm }) => {
  const rpm = telemetry?.rpm ?? 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
      <div className="flex-[1.25] min-h-0 bg-[#060912] border border-blue-900/60 rounded-xl px-3 py-1.5 flex items-center justify-center relative overflow-hidden">
        <LinearRampTachometer
          rpm={rpm}
          maxRpm={maxRpm}
          shiftLightRpm={shiftLightRpm}
          tpsPercent={telemetry?.tpsPercent ?? null}
          speedKmh={telemetry?.speedKmh ?? null}
          ectTemp={telemetry?.ectTemp ?? null}
          gear={telemetry?.gear ?? null}
          overTemp={Boolean(telemetry && telemetry.ectTemp > 105)}
        />
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-6 grid-rows-2 gap-1.5">
        <GaugeMetricCard
          label="ส่วนผสม AFR / O2"
          value={telemetry ? telemetry.afr.toFixed(2) : '--'}
          unit="AFR"
          sub={`O2: ${telemetry ? telemetry.o2Volt.toFixed(2) : '--'} V`}
          accent="text-emerald-400"
        />
        <GaugeMetricCard
          label="เวลาฉีดน้ำมัน (Inj)"
          value={telemetry ? telemetry.injPulseMs.toFixed(2) : '--'}
          unit="ms"
          sub="Injector Pulse"
          accent="text-rose-400"
        />
        <GaugeMetricCard
          label="องศาไฟจุดระเบิด"
          value={telemetry ? telemetry.ignAdvance.toFixed(1) : '--'}
          unit="° BTDC"
          sub="Ignition Advance"
          accent="text-amber-400"
        />
        <GaugeMetricCard
          label="ลิ้นเร่ง (TPS)"
          value={telemetry ? telemetry.tpsPercent.toFixed(1) : '--'}
          unit="%"
          sub={`Volt: ${telemetry ? telemetry.tpsVolt.toFixed(2) : '--'} V`}
          accent="text-cyan-400"
        />
        <GaugeMetricCard
          label="แรงดันท่อไอดี (MAP)"
          value={telemetry ? telemetry.mapKpa.toFixed(0) : '--'}
          unit="kPa"
          sub="Manifold Pressure"
          accent="text-cyan-300"
        />
        <GaugeMetricCard
          label="แบตเตอรี่ (Batt)"
          value={telemetry ? telemetry.battVolt.toFixed(1) : '--'}
          unit="V"
          sub={telemetry && telemetry.battVolt < 12.2 ? 'ไฟต่ำ!' : 'ชาร์จปกติ'}
          accent={
            telemetry && telemetry.battVolt < 12.2 ? 'text-amber-400' : 'text-emerald-300'
          }
        />
        <GaugeMetricCard
          label="อุณหภูมิน้ำ (ECT)"
          value={telemetry ? telemetry.ectTemp.toFixed(0) : '--'}
          unit="°C"
          sub={telemetry && telemetry.ectTemp > 105 ? 'เตือนความร้อน!' : 'Coolant Temp'}
          accent={
            telemetry && telemetry.ectTemp > 105 ? 'text-rose-400' : 'text-emerald-400'
          }
        />
        <GaugeMetricCard
          label="อุณหภูมิไอดี (IAT)"
          value={telemetry ? telemetry.iatTemp.toFixed(0) : '--'}
          unit="°C"
          sub="Intake Air Temp"
          accent="text-slate-100"
        />
        <GaugeMetricCard
          label="วาล์วเดินเบา (ISC)"
          value={telemetry ? telemetry.iscDuty.toFixed(0) : '--'}
          unit="%"
          sub="IACV Duty"
          accent="text-slate-200"
        />
        <GaugeMetricCard
          label="ความเร็วรถ (VSS)"
          value={telemetry ? telemetry.speedKmh.toFixed(0) : '--'}
          unit="km/h"
          sub={`GEAR ${telemetry?.gear === 0 ? 'N' : telemetry?.gear ?? 'N'}`}
          accent="text-cyan-300"
        />
        <GaugeMetricCard
          label="รหัสกล่อง ECM"
          value={project?.ecmPartNumber || '--'}
          unit=""
          sub={project?.protocolLabel.split(' ')[1] || 'K-Line'}
          accent="text-slate-200"
          smallValue
        />
        <GaugeMetricCard
          label="Log Buffer / λ"
          value={
            telemetry ? (telemetry.afr / (project?.stoichAfr || 14.7)).toFixed(3) : '--'
          }
          unit="λ"
          sub={`${history.length} pts recorded`}
          accent="text-amber-300"
        />
      </div>
    </div>
  );
};

/* ============================================================================
 * STYLE 2: Dual Analog Motorsport Pod (เข็มวัดรอบ + เข็ม AFR & TPS/MAP)
 * ========================================================================== */
const DualAnalogPodGaugeFace: React.FC<{
  project: EcuProject | null;
  telemetry: LiveTelemetryFrame | null;
  maxRpm: number;
  shiftLightRpm: number;
}> = ({ project, telemetry, maxRpm, shiftLightRpm }) => {
  const rpm = telemetry?.rpm ?? 0;
  const afr = telemetry?.afr ?? 14.7;
  const tps = telemetry?.tpsPercent ?? 0;
  const speed = telemetry?.speedKmh ?? null;
  const gear = telemetry?.gear ?? null;
  const stoich = project?.stoichAfr || 14.7;
  const isShiftActive = rpm >= shiftLightRpm && rpm > 0;

  return (
    <div className="flex-1 min-h-0 grid grid-cols-12 gap-2 overflow-hidden">
      {/* Left 6 Columns: Primary Circular Analog Tachometer */}
      <div className="col-span-6 min-h-0 bg-[#060912] border border-blue-900/60 rounded-xl p-2 flex flex-col items-center justify-center relative overflow-hidden">
        <AnalogTachometerDial
          rpm={rpm}
          maxRpm={maxRpm}
          shiftLightRpm={shiftLightRpm}
          speedKmh={speed}
          gear={gear}
          isShiftActive={isShiftActive}
        />
      </div>

      {/* Right 6 Columns: Dual Auxiliary Analog Dials (Top) + 8 Precision Readouts (Bottom) */}
      <div className="col-span-6 min-h-0 flex flex-col gap-2 overflow-hidden">
        <div className="flex-[1.15] min-h-0 grid grid-cols-2 gap-2">
          <div className="bg-[#060912] border border-blue-900/60 rounded-xl p-2 flex flex-col items-center justify-center min-h-0">
            <AnalogMiniDial
              title="AFR MIXTURE"
              value={telemetry ? afr : 14.7}
              displayValue={telemetry ? afr.toFixed(2) : '--'}
              unit={`λ ${telemetry ? (afr / stoich).toFixed(2) : '--'}`}
              min={10}
              max={17}
              ticks={[10, 12, 14, 16, 17]}
              accentColor="#10B981"
              zones={[
                { from: 10, to: 12.2, color: '#F59E0B' },
                { from: 12.2, to: 14.9, color: '#10B981' },
                { from: 14.9, to: 17, color: '#E11D48' },
              ]}
              subLabel={`O2: ${telemetry ? telemetry.o2Volt.toFixed(2) : '--'} V`}
            />
          </div>

          <div className="bg-[#060912] border border-blue-900/60 rounded-xl p-2 flex flex-col items-center justify-center min-h-0">
            <AnalogMiniDial
              title="THROTTLE (TPS)"
              value={telemetry ? tps : 0}
              displayValue={telemetry ? tps.toFixed(1) : '--'}
              unit="%"
              min={0}
              max={100}
              ticks={[0, 25, 50, 75, 100]}
              accentColor="#06B6D4"
              zones={[
                { from: 0, to: 70, color: '#06B6D4' },
                { from: 70, to: 100, color: '#F59E0B' },
              ]}
              subLabel={`TPS ${telemetry ? telemetry.tpsVolt.toFixed(2) : '--'}V · MAP ${
                telemetry ? telemetry.mapKpa.toFixed(0) : '--'
              } kPa`}
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-4 grid-rows-2 gap-1.5">
          <GaugeMetricCard
            label="ความเร็ว (VSS)"
            value={telemetry ? telemetry.speedKmh.toFixed(0) : '--'}
            unit="km/h"
            sub={`GEAR ${gear === 0 ? 'N' : gear ?? 'N'}`}
            accent="text-cyan-300"
          />
          <GaugeMetricCard
            label="เวลาฉีด (Inj)"
            value={telemetry ? telemetry.injPulseMs.toFixed(2) : '--'}
            unit="ms"
            sub="Injector Pulse"
            accent="text-rose-400"
          />
          <GaugeMetricCard
            label="องศาไฟ (Ign)"
            value={telemetry ? telemetry.ignAdvance.toFixed(1) : '--'}
            unit="°"
            sub="BTDC Advance"
            accent="text-amber-400"
          />
          <GaugeMetricCard
            label="น้ำหม้อน้ำ (ECT)"
            value={telemetry ? telemetry.ectTemp.toFixed(0) : '--'}
            unit="°C"
            sub={telemetry && telemetry.ectTemp > 105 ? 'เตือนความร้อน!' : 'Coolant'}
            accent={
              telemetry && telemetry.ectTemp > 105 ? 'text-rose-400' : 'text-emerald-400'
            }
          />
          <GaugeMetricCard
            label="ไอดี (IAT)"
            value={telemetry ? telemetry.iatTemp.toFixed(0) : '--'}
            unit="°C"
            sub="Intake Air"
            accent="text-slate-100"
          />
          <GaugeMetricCard
            label="แรงดันท่อ (MAP)"
            value={telemetry ? telemetry.mapKpa.toFixed(0) : '--'}
            unit="kPa"
            sub="Manifold"
            accent="text-cyan-300"
          />
          <GaugeMetricCard
            label="แบตเตอรี่"
            value={telemetry ? telemetry.battVolt.toFixed(1) : '--'}
            unit="V"
            sub={telemetry && telemetry.battVolt < 12.2 ? 'ไฟต่ำ!' : 'ชาร์จปกติ'}
            accent={
              telemetry && telemetry.battVolt < 12.2 ? 'text-amber-400' : 'text-emerald-300'
            }
          />
          <GaugeMetricCard
            label="เดินเบา (ISC)"
            value={telemetry ? telemetry.iscDuty.toFixed(0) : '--'}
            unit="%"
            sub="IACV Duty"
            accent="text-slate-200"
          />
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * STYLE 3: Track Pro & Peak Hold HUD (จอสนาม + Peak Hold + Live Sparklines)
 * ========================================================================== */
const TrackPeakProGaugeFace: React.FC<{
  project: EcuProject | null;
  telemetry: LiveTelemetryFrame | null;
  history: LiveTelemetryFrame[];
  peaks: PeakHoldStats;
  onResetPeaks: () => void;
  maxRpm: number;
  shiftLightRpm: number;
}> = ({ project, telemetry, history, peaks, onResetPeaks, maxRpm, shiftLightRpm }) => {
  const rpm = telemetry?.rpm ?? 0;
  const totalSegs = 48;
  const activeSegs = Math.round(Math.max(0, Math.min(1, rpm / Math.max(1000, maxRpm))) * totalSegs);
  const peakSegIdx = Math.round(
    Math.max(0, Math.min(1, peaks.maxRpm / Math.max(1000, maxRpm))) * (totalSegs - 1)
  );
  const shiftSegIdx = Math.round(
    Math.max(0, Math.min(1, shiftLightRpm / Math.max(1000, maxRpm))) * totalSegs
  );
  const isShiftActive = rpm >= shiftLightRpm && rpm > 0;
  const stoich = project?.stoichAfr || 14.7;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
      {/* Top Track Banner: Segmented Bar Tach + Peak Marker + Hero RPM / Gear / Speed */}
      <div className="bg-[#060912] border border-blue-900/60 rounded-xl px-3 py-2 flex flex-col gap-2 shrink-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <span className="text-[11px] font-mono-tabular text-cyan-400 font-bold tracking-wider">
              ENGINE RPM
            </span>
            <span
              className={`text-4xl md:text-5xl font-black font-mono-tabular leading-none ${
                isShiftActive ? 'text-rose-400' : 'text-white'
              }`}
            >
              {rpm.toLocaleString()}
            </span>
            <span className="text-xs font-mono-tabular text-amber-300">
              PEAK {peaks.maxRpm.toLocaleString()}
            </span>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-right">
              <div className="text-[10px] font-mono-tabular text-slate-400">SPEED / PEAK</div>
              <div className="text-2xl font-black font-mono-tabular text-cyan-300 leading-none">
                {telemetry ? telemetry.speedKmh.toFixed(0) : '--'}
                <span className="text-xs text-slate-400 ml-1">km/h</span>
                <span className="text-xs text-amber-300 ml-2">
                  ({peaks.maxSpeed.toFixed(0)})
                </span>
              </div>
            </div>

            <div className="px-3 py-1 rounded-lg bg-[#0D1426] border border-cyan-500/40 text-center">
              <div className="text-[9px] font-mono-tabular text-slate-400 leading-none">GEAR</div>
              <div className="text-2xl font-black font-mono-tabular text-emerald-300 leading-tight">
                {telemetry?.gear === 0 ? 'N' : telemetry?.gear ?? 'N'}
              </div>
            </div>

            <button
              type="button"
              onClick={onResetPeaks}
              className="h-7 px-2.5 rounded bg-[#141C2E] hover:bg-[#1E2A45] border border-[#2C3A57] text-[11px] font-semibold text-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              title="รีเซ็ตค่า Peak สูงสุดทั้งหมด"
            >
              <RotateCcw className="w-3 h-3 text-amber-400" />
              <span>รีเซ็ต Peak</span>
            </button>
          </div>
        </div>

        {/* 48-Segment Bar Graph with Peak Hold Pip */}
        <div className="grid grid-cols-[repeat(48,minmax(0,1fr))] gap-0.5 h-6 items-end">
          {Array.from({ length: totalSegs }).map((_, idx) => {
            const lit = idx < activeSegs;
            const isPeakPip = peaks.maxRpm > 0 && idx === peakSegIdx;
            const colorClass =
              idx >= shiftSegIdx
                ? 'bg-rose-500'
                : idx >= shiftSegIdx - 7
                ? 'bg-amber-400'
                : idx < 10
                ? 'bg-cyan-400'
                : 'bg-emerald-400';

            return (
              <div key={idx} className="h-full flex flex-col justify-end relative">
                {isPeakPip && (
                  <div className="absolute -top-1 inset-x-0 h-1 bg-amber-300 rounded-sm" />
                )}
                <div
                  className={`w-full rounded-sm transition-opacity ${colorClass}`}
                  style={{
                    height: idx < 12 ? `${55 + idx * 3.5}%` : '100%',
                    opacity: lit ? 0.96 : isPeakPip ? 0.55 : 0.14,
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Main 4 Track Pro Live Readout + Sparkline Columns */}
      <div className="flex-1 min-h-0 grid grid-cols-4 gap-2 overflow-hidden">
        {/* Channel 1: AFR & Lambda */}
        <TrackChannelCard
          title="ส่วนผสม AFR / Lambda"
          primaryValue={telemetry ? telemetry.afr.toFixed(2) : '--'}
          unit="AFR"
          accentClass="text-emerald-400"
          sparkColor="#10B981"
          history={history}
          extractor={(f) => f.afr}
          minDomain={10}
          maxDomain={17}
          metrics={[
            {
              label: 'Lambda (λ)',
              value: telemetry ? (telemetry.afr / stoich).toFixed(3) : '--',
            },
            {
              label: 'O2 Sensor',
              value: `${telemetry ? telemetry.o2Volt.toFixed(2) : '--'} V`,
            },
            {
              label: 'AFR Range',
              value:
                peaks.minAfr !== null && peaks.maxAfr !== null
                  ? `${peaks.minAfr.toFixed(1)}–${peaks.maxAfr.toFixed(1)}`
                  : '--',
            },
          ]}
        />

        {/* Channel 2: Throttle & MAP */}
        <TrackChannelCard
          title="ลิ้นเร่ง TPS / แรงดัน MAP"
          primaryValue={telemetry ? telemetry.tpsPercent.toFixed(1) : '--'}
          unit="%"
          accentClass="text-cyan-400"
          sparkColor="#06B6D4"
          history={history}
          extractor={(f) => f.tpsPercent}
          minDomain={0}
          maxDomain={100}
          metrics={[
            {
              label: 'TPS Peak',
              value: `${peaks.maxTps.toFixed(1)} %`,
            },
            {
              label: 'TPS Volt',
              value: `${telemetry ? telemetry.tpsVolt.toFixed(2) : '--'} V`,
            },
            {
              label: 'MAP Load',
              value: `${telemetry ? telemetry.mapKpa.toFixed(0) : '--'} kPa`,
            },
          ]}
        />

        {/* Channel 3: Ignition & Fuel Pulse */}
        <TrackChannelCard
          title="องศาไฟ & เวลาฉีดน้ำมัน"
          primaryValue={telemetry ? telemetry.ignAdvance.toFixed(1) : '--'}
          unit="° BTDC"
          accentClass="text-amber-400"
          sparkColor="#F59E0B"
          history={history}
          extractor={(f) => f.ignAdvance}
          minDomain={0}
          maxDomain={50}
          metrics={[
            {
              label: 'Ign Peak',
              value: `${peaks.maxIgn.toFixed(1)} °`,
            },
            {
              label: 'Inj Pulse',
              value: `${telemetry ? telemetry.injPulseMs.toFixed(2) : '--'} ms`,
            },
            {
              label: 'Inj Peak',
              value: `${peaks.maxInj.toFixed(2)} ms`,
            },
          ]}
        />

        {/* Channel 4: Engine Temps & Voltage */}
        <TrackChannelCard
          title="ความร้อน & ระบบไฟ ECU"
          primaryValue={telemetry ? telemetry.ectTemp.toFixed(0) : '--'}
          unit="°C ECT"
          accentClass={
            telemetry && telemetry.ectTemp > 105 ? 'text-rose-400' : 'text-emerald-300'
          }
          sparkColor="#38BDF8"
          history={history}
          extractor={(f) => f.rpm}
          minDomain={0}
          maxDomain={maxRpm}
          metrics={[
            {
              label: 'ECT Peak',
              value: `${peaks.maxEct.toFixed(0)} °C`,
            },
            {
              label: 'IAT / ISC',
              value: `${telemetry ? telemetry.iatTemp.toFixed(0) : '--'}°C / ${
                telemetry ? telemetry.iscDuty.toFixed(0) : '--'
              }%`,
            },
            {
              label: 'Battery',
              value: `${telemetry ? telemetry.battVolt.toFixed(1) : '--'} V`,
            },
          ]}
        />
      </div>
    </div>
  );
};

/* ============================================================================
 * SVG Components: Circular Analog Dial, Mini Pod Dial, Sparkline Card, etc.
 * ========================================================================== */
const polarToCartesian = (cx: number, cy: number, r: number, angleDeg: number) => {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
};

const describeArc = (
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
) => {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(
    2
  )} ${end.y.toFixed(2)}`;
};

const AnalogTachometerDial: React.FC<{
  rpm: number;
  maxRpm: number;
  shiftLightRpm: number;
  speedKmh: number | null;
  gear: number | null;
  isShiftActive: boolean;
}> = ({ rpm, maxRpm, shiftLightRpm, speedKmh, gear, isShiftActive }) => {
  const cx = 180;
  const cy = 175;
  const radius = 142;
  const startAngle = -135;
  const endAngle = 135;
  const span = endAngle - startAngle;
  const maxStepK = Math.round(maxRpm / 1000);

  const clampedPct = Math.max(0, Math.min(1, rpm / Math.max(1000, maxRpm)));
  const needleAngle = startAngle + clampedPct * span;
  const shiftPct = Math.max(0, Math.min(1, shiftLightRpm / Math.max(1000, maxRpm)));
  const shiftAngle = startAngle + shiftPct * span;

  return (
    <svg viewBox="0 0 360 340" className="w-full h-full select-none" preserveAspectRatio="xMidYMid meet">
      {/* Outer Bezel */}
      <circle
        cx={cx}
        cy={cy}
        r={radius + 14}
        fill="#080C17"
        stroke={isShiftActive ? '#E11D48' : '#1E3A8A'}
        strokeWidth={isShiftActive ? '3' : '2'}
      />
      <circle cx={cx} cy={cy} r={radius + 4} fill="none" stroke="#16213A" strokeWidth="1" />

      {/* Background Track Arc */}
      <path
        d={describeArc(cx, cy, radius - 10, startAngle, endAngle)}
        fill="none"
        stroke="#131C30"
        strokeWidth="12"
        strokeLinecap="round"
      />

      {/* Redline Zone Arc */}
      <path
        d={describeArc(cx, cy, radius - 10, shiftAngle, endAngle)}
        fill="none"
        stroke="#E11D48"
        strokeOpacity="0.35"
        strokeWidth="12"
      />

      {/* Active Swept RPM Arc */}
      {clampedPct > 0.01 && (
        <path
          d={describeArc(cx, cy, radius - 10, startAngle, needleAngle)}
          fill="none"
          stroke={isShiftActive ? '#EF4444' : rpm >= shiftLightRpm * 0.85 ? '#F59E0B' : '#06B6D4'}
          strokeWidth="12"
          strokeLinecap="round"
        />
      )}

      {/* Minor & Major Scale Ticks + Numbers */}
      {Array.from({ length: maxStepK * 2 + 1 }).map((_, idx) => {
        const isMajor = idx % 2 === 0;
        const frac = idx / (maxStepK * 2);
        const angle = startAngle + frac * span;
        const outer = polarToCartesian(cx, cy, radius - 2, angle);
        const inner = polarToCartesian(cx, cy, radius - (isMajor ? 18 : 10), angle);
        const labelPos = polarToCartesian(cx, cy, radius - 34, angle);
        const isRed = frac * maxRpm >= shiftLightRpm;

        return (
          <g key={idx}>
            <line
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              stroke={isRed ? '#FB7185' : isMajor ? '#E2E8F0' : '#475569'}
              strokeWidth={isMajor ? 2.4 : 1.2}
            />
            {isMajor && (
              <text
                x={labelPos.x}
                y={labelPos.y + 5}
                textAnchor="middle"
                fill={isRed ? '#FB7185' : '#CBD5E1'}
                fontSize="14"
                fontWeight="800"
                fontFamily="JetBrains Mono, monospace"
              >
                {idx / 2}
              </text>
            )}
          </g>
        );
      })}

      {/* Center Digital HUD Inside Dial */}
      <text
        x={cx}
        y={cy - 44}
        textAnchor="middle"
        fill="#64748B"
        fontSize="11"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        x1000 RPM
      </text>

      {/* Needle */}
      <g
        transform={`rotate(${needleAngle} ${cx} ${cy})`}
        style={{ transition: 'transform 90ms linear' }}
      >
        <polygon points={`${cx - 4},${cy + 16} ${cx + 4},${cy + 16} ${cx},${cy - radius + 16}`} fill="#F43F5E" />
      </g>
      <circle cx={cx} cy={cy} r="13" fill="#0F172A" stroke="#38BDF8" strokeWidth="2.5" />
      <circle cx={cx} cy={cy} r="5" fill="#F43F5E" />

      {/* Bottom Readout Window */}
      <rect
        x={cx - 86}
        y={cy + 34}
        width="172"
        height="72"
        rx="8"
        fill="#0B1120"
        stroke={isShiftActive ? '#E11D48' : '#1E3A8A'}
        strokeWidth="1.5"
      />
      <text
        x={cx}
        y={cy + 68}
        textAnchor="middle"
        fill={isShiftActive ? '#FB7185' : '#F8FAFC'}
        fontSize="30"
        fontWeight="900"
        fontFamily="JetBrains Mono, monospace"
      >
        {rpm.toLocaleString()}
      </text>
      <text
        x={cx}
        y={cy + 92}
        textAnchor="middle"
        fill="#38BDF8"
        fontSize="12"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        {speedKmh !== null ? `${speedKmh.toFixed(0)} KM/H` : '-- KM/H'} · GEAR{' '}
        {gear === 0 ? 'N' : gear ?? 'N'}
      </text>
    </svg>
  );
};

const AnalogMiniDial: React.FC<{
  title: string;
  value: number;
  displayValue: string;
  unit: string;
  min: number;
  max: number;
  ticks: number[];
  accentColor: string;
  zones: { from: number; to: number; color: string }[];
  subLabel: string;
}> = ({ title, value, displayValue, unit, min, max, ticks, accentColor, zones, subLabel }) => {
  const cx = 110;
  const cy = 96;
  const r = 68;
  const startA = -125;
  const endA = 125;
  const span = endA - startA;
  const norm = (v: number) => Math.max(0, Math.min(1, (v - min) / Math.max(1e-6, max - min)));
  const needleA = startA + norm(value) * span;

  return (
    <svg viewBox="0 0 220 175" className="w-full h-full select-none" preserveAspectRatio="xMidYMid meet">
      <text
        x={cx}
        y="16"
        textAnchor="middle"
        fill="#94A3B8"
        fontSize="10.5"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        {title}
      </text>

      {zones.map((z, i) => (
        <path
          key={i}
          d={describeArc(cx, cy, r, startA + norm(z.from) * span, startA + norm(z.to) * span)}
          fill="none"
          stroke={z.color}
          strokeOpacity="0.35"
          strokeWidth="8"
        />
      ))}

      {ticks.map((t, i) => {
        const a = startA + norm(t) * span;
        const p1 = polarToCartesian(cx, cy, r - 8, a);
        const p2 = polarToCartesian(cx, cy, r + 4, a);
        const lp = polarToCartesian(cx, cy, r - 20, a);
        return (
          <g key={i}>
            <line x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#CBD5E1" strokeWidth="1.5" />
            <text
              x={lp.x}
              y={lp.y + 3}
              textAnchor="middle"
              fill="#64748B"
              fontSize="9"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              {t}
            </text>
          </g>
        );
      })}

      <g
        transform={`rotate(${needleA} ${cx} ${cy})`}
        style={{ transition: 'transform 90ms linear' }}
      >
        <polygon points={`${cx - 2.5},${cy + 10} ${cx + 2.5},${cy + 10} ${cx},${cy - r + 6}`} fill={accentColor} />
      </g>
      <circle cx={cx} cy={cy} r="7" fill="#0F172A" stroke={accentColor} strokeWidth="2" />

      <text
        x={cx}
        y={cy + 38}
        textAnchor="middle"
        fill="#F8FAFC"
        fontSize="24"
        fontWeight="900"
        fontFamily="JetBrains Mono, monospace"
      >
        {displayValue}
        <tspan fontSize="11" fill="#94A3B8" dx="4">
          {unit}
        </tspan>
      </text>
      <text
        x={cx}
        y={cy + 58}
        textAnchor="middle"
        fill="#64748B"
        fontSize="10"
        fontWeight="600"
        fontFamily="JetBrains Mono, monospace"
      >
        {subLabel}
      </text>
    </svg>
  );
};

const TrackChannelCard: React.FC<{
  title: string;
  primaryValue: string;
  unit: string;
  accentClass: string;
  sparkColor: string;
  history: LiveTelemetryFrame[];
  extractor: (f: LiveTelemetryFrame) => number;
  minDomain: number;
  maxDomain: number;
  metrics: { label: string; value: string }[];
}> = ({
  title,
  primaryValue,
  unit,
  accentClass,
  sparkColor,
  history,
  extractor,
  minDomain,
  maxDomain,
  metrics,
}) => {
  const slice = history.slice(-45);
  const w = 220;
  const h = 56;
  const range = Math.max(1e-6, maxDomain - minDomain);
  const points =
    slice.length >= 2
      ? slice
          .map((f, i) => {
            const x = (i / (slice.length - 1)) * w;
            const norm = Math.max(0, Math.min(1, (extractor(f) - minDomain) / range));
            const y = h - 4 - norm * (h - 8);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : '';

  return (
    <div className="bg-[#060912] border border-blue-900/60 rounded-xl p-2.5 flex flex-col justify-between min-h-0 overflow-hidden">
      <div>
        <div className="text-[11px] font-semibold text-slate-400 truncate">{title}</div>
        <div className="flex items-baseline gap-1.5 mt-1">
          <span className={`text-3xl font-black font-mono-tabular leading-none ${accentClass}`}>
            {primaryValue}
          </span>
          <span className="text-xs font-mono-tabular text-slate-400">{unit}</span>
        </div>
      </div>

      {/* Live Micro Sparkline */}
      <div className="h-14 w-full bg-[#090E1B] border border-[#172136] rounded px-1 py-0.5 my-1 flex items-center justify-center">
        {points ? (
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-full" preserveAspectRatio="none">
            <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="#17223B" strokeDasharray="3 3" />
            <polyline fill="none" stroke={sparkColor} strokeWidth="2" points={points} />
          </svg>
        ) : (
          <span className="text-[10px] font-mono-tabular text-slate-600">รอรับสตรีม...</span>
        )}
      </div>

      {/* 3 Sub-Metrics */}
      <div className="flex flex-col gap-1 border-t border-[#161F33] pt-1.5">
        {metrics.map((m) => (
          <div key={m.label} className="flex items-center justify-between text-[11px] font-mono-tabular">
            <span className="text-slate-400 truncate">{m.label}</span>
            <span className="text-slate-100 font-bold shrink-0">{m.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

interface LinearRampTachometerProps {
  rpm: number;
  maxRpm: number;
  shiftLightRpm: number;
  tpsPercent: number | null;
  speedKmh: number | null;
  ectTemp: number | null;
  gear: number | null;
  overTemp: boolean;
}

const LinearRampTachometer: React.FC<LinearRampTachometerProps> = ({
  rpm,
  maxRpm,
  shiftLightRpm,
  tpsPercent,
  speedKmh,
  ectTemp,
  gear,
  overTemp,
}) => {
  const totalSegs = 40;
  const rampEndIdx = 10;
  const rpmPct = Math.max(0, Math.min(1, rpm / Math.max(1000, maxRpm)));
  const activeCount = Math.round(rpmPct * totalSegs);
  const shiftIdx = Math.round(
    (Math.max(3000, Math.min(maxRpm, shiftLightRpm)) / Math.max(1000, maxRpm)) * totalSegs
  );
  const isShiftActive = rpm >= shiftLightRpm && rpm > 0;
  const maxStepK = Math.round(maxRpm / 1000);

  const getBarCenter = (i: number) => {
    const startX = 48;
    const endX = 918;
    const x = startX + (i / (totalSegs - 1)) * (endX - startX);
    if (i < rampEndIdx) {
      const t = i / rampEndIdx;
      const y = 200 - t * 76;
      return { x, y, isRamp: true };
    }
    return { x, y: 124, isRamp: false };
  };

  const shiftPos = getBarCenter(Math.max(0, Math.min(totalSegs - 1, shiftIdx)));

  return (
    <svg
      viewBox="0 0 960 250"
      className="w-full h-full select-none"
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <linearGradient id="hudBlueStroke" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#06B6D4" />
          <stop offset="50%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#06B6D4" />
        </linearGradient>
      </defs>

      <polygon
        points="20,10 210,10 185,46 42,46"
        fill="#081024"
        stroke="#2563EB"
        strokeWidth="1.8"
      />
      <text
        x="114"
        y="33"
        textAnchor="middle"
        fill="#67E8F9"
        fontSize="16"
        fontWeight="700"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        LOAD
      </text>

      <polygon
        points="222,10 530,10 555,46 196,46"
        fill="#081024"
        stroke="#2563EB"
        strokeWidth="1.8"
      />
      <text
        x="380"
        y="35"
        textAnchor="middle"
        fill="#E0F2FE"
        fontSize="24"
        fontWeight="800"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        {tpsPercent !== null ? `${tpsPercent.toFixed(0)} %` : '-- %'}
      </text>

      <polygon
        points="544,10 940,10 918,46 568,46"
        fill="#081024"
        stroke={isShiftActive ? '#E11D48' : '#2563EB'}
        strokeWidth="1.8"
      />
      <text
        x="742"
        y="33"
        textAnchor="middle"
        fill={isShiftActive ? '#FB7185' : '#FCD34D'}
        fontSize="14"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        SHIFT LIGHT: {shiftLightRpm.toLocaleString()} RPM
      </text>

      <text
        x="48"
        y="80"
        fill="#38BDF8"
        fontSize="17"
        fontWeight="800"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        TECHO
      </text>
      <text
        x="52"
        y="102"
        fill="#94A3B8"
        fontSize="14"
        fontWeight="700"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        RPM
      </text>

      <text
        x="445"
        y="104"
        textAnchor="middle"
        fill={isShiftActive ? '#EF4444' : '#F8FAFC'}
        fontSize="60"
        fontWeight="900"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        {rpm.toLocaleString()}
      </text>

      <text
        x="855"
        y="98"
        textAnchor="end"
        fill={overTemp ? '#F43F5E' : '#38BDF8'}
        fontSize="28"
        fontWeight="800"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        {ectTemp !== null ? `${ectTemp.toFixed(0)}°C` : '--°C'}
      </text>
      <text
        x="865"
        y="96"
        fill="#64748B"
        fontSize="12"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        ECT
      </text>

      <polygon
        points={`${shiftPos.x - 6},${shiftPos.y - 24} ${shiftPos.x + 6},${shiftPos.y - 24} ${shiftPos.x},${shiftPos.y - 15}`}
        fill="#EF4444"
      />

      {Array.from({ length: totalSegs }).map((_, i) => {
        const { x, y, isRamp } = getBarCenter(i);
        const active = i < activeCount;
        const ratio = i / (totalSegs - 1);

        let barColor = '#84CC16';
        if (i >= shiftIdx) {
          barColor = '#EF4444';
        } else if (ratio >= shiftIdx / totalSegs - 0.14) {
          barColor = '#F59E0B';
        } else if (i < 6) {
          barColor = '#22C55E';
        }

        const w = 15;
        const h = 23;
        const skew = isRamp ? -16 : -6;
        return (
          <g key={i} transform={`translate(${x}, ${y}) skewX(${skew})`}>
            <rect
              x={-w / 2}
              y={-h / 2}
              width={w}
              height={h}
              rx={2}
              fill={barColor}
              opacity={active ? 0.98 : 0.15}
            />
          </g>
        );
      })}

      <polyline
        points="42,222 250,148 924,148"
        fill="none"
        stroke="url(#hudBlueStroke)"
        strokeWidth="2.2"
      />

      {Array.from({ length: maxStepK + 1 }).map((_, k) => {
        if (maxStepK > 11 && k % 2 !== 0 && k !== maxStepK) return null;
        const idx = Math.min(totalSegs - 1, Math.round((k / maxStepK) * (totalSegs - 1)));
        const pos = getBarCenter(idx);
        return (
          <text
            key={k}
            x={pos.x}
            y={pos.y + 42}
            textAnchor="middle"
            fill={k * 1000 >= shiftLightRpm ? '#F87171' : '#FACC15'}
            fontSize="17"
            fontWeight="800"
            fontStyle="italic"
            fontFamily="JetBrains Mono, monospace"
          >
            {k}
          </text>
        );
      })}

      <polygon
        points="310,244 355,180 605,180 650,244"
        fill="#080F20"
        stroke="#2563EB"
        strokeWidth="2"
      />
      <text
        x="480"
        y="218"
        textAnchor="middle"
        fill="#EF4444"
        fontSize="34"
        fontWeight="900"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        {speedKmh !== null ? speedKmh.toFixed(0) : '--'}
      </text>
      <text
        x="415"
        y="238"
        textAnchor="end"
        fill="#38BDF8"
        fontSize="12"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        SPEED
      </text>
      <text
        x="535"
        y="238"
        textAnchor="start"
        fill="#94A3B8"
        fontSize="12"
        fontWeight="700"
        fontFamily="JetBrains Mono, monospace"
      >
        KM/H · GEAR {gear === 0 ? 'N' : gear ?? 'N'}
      </text>

      <text
        x="915"
        y="198"
        textAnchor="end"
        fill="#38BDF8"
        fontSize="14"
        fontWeight="700"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        x1000 RPM
      </text>
      <text
        x="915"
        y="222"
        textAnchor="end"
        fill="#60A5FA"
        fontSize="18"
        fontWeight="800"
        fontStyle="italic"
        fontFamily="JetBrains Mono, monospace"
      >
        TECHO
      </text>
    </svg>
  );
};

interface GaugeMetricCardProps {
  label: string;
  value: string;
  unit: string;
  sub: string;
  accent: string;
  smallValue?: boolean;
}

const GaugeMetricCard: React.FC<GaugeMetricCardProps> = ({
  label,
  value,
  unit,
  sub,
  accent,
  smallValue,
}) => (
  <div className="p-2 rounded-lg bg-[#070B14] border border-blue-900/50 hover:border-cyan-500/50 transition-colors flex flex-col justify-between min-h-0">
    <div className="text-[10.5px] text-slate-400 truncate">{label}</div>
    <div className="flex items-baseline gap-1 my-0.5 min-w-0">
      <span
        className={`${
          smallValue ? 'text-xs' : 'text-[22px]'
        } font-bold font-mono-tabular truncate leading-none ${accent}`}
      >
        {value}
      </span>
      {unit && <span className="text-[10px] font-mono-tabular text-slate-400">{unit}</span>}
    </div>
    <div className="text-[9.5px] text-slate-500 truncate">{sub}</div>
  </div>
);

const LiveWaveformSvg: React.FC<{
  history: LiveTelemetryFrame[];
  maxRpm: number;
}> = ({ history, maxRpm }) => {
  const width = 960;
  const height = 340;
  const pointsCount = 100;
  const slice = history.slice(-pointsCount);

  if (slice.length < 2) {
    return (
      <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
        รอรับสตรีมข้อมูลจากกล่อง ECU...
      </div>
    );
  }

  const makePath = (extractor: (f: LiveTelemetryFrame) => number, min: number, max: number) => {
    const range = Math.max(1e-6, max - min);
    return slice
      .map((f, i) => {
        const x = (i / (pointsCount - 1)) * width;
        const norm = Math.max(0, Math.min(1, (extractor(f) - min) / range));
        const y = height - 14 - norm * (height - 28);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-full" preserveAspectRatio="none">
      <line x1="0" y1={height * 0.25} x2={width} y2={height * 0.25} stroke="#171D2B" />
      <line x1="0" y1={height * 0.5} x2={width} y2={height * 0.5} stroke="#171D2B" />
      <line x1="0" y1={height * 0.75} x2={width} y2={height * 0.75} stroke="#171D2B" />

      <polyline fill="none" stroke="#06B6D4" strokeWidth="2.2" points={makePath((f) => f.rpm, 0, maxRpm)} />
      <polyline fill="none" stroke="#F59E0B" strokeWidth="2.0" points={makePath((f) => f.tpsPercent, 0, 100)} />
      <polyline fill="none" stroke="#10B981" strokeWidth="2.0" points={makePath((f) => f.afr, 10, 17)} />
      <polyline fill="none" stroke="#E11D48" strokeWidth="1.8" points={makePath((f) => f.ignAdvance, 0, 50)} />
    </svg>
  );
};
