import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Cpu,
  Database,
  CheckCircle2,
  AlertOctagon,
  SkipBack,
  SkipForward,
  FastForward,
  Code2,
  Terminal,
  SlidersHorizontal,
  Plus,
  Trash2,
  Download,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { simulateProgram } from '../compiler/compile';
import {
  formatListadoToEditableAsm,
  getDefaultCustomAsm,
  parseCustomAssembly,
} from '../compiler/customAsmParser';
import { generateRiscvTrace } from '../compiler/riscv/trace';
import { generateMipsTrace } from '../compiler/mips/trace';
import { generateArmTrace } from '../compiler/arm/trace';
import { VariableSymbol } from '../compiler/semantic';
import type {
  ArchMetadata,
  AssembledLine,
  CpsrFlags,
  ExtraSimInit,
  TargetArch,
} from '../compiler/types';
import { RiscvDatapathDiagram } from './RiscvDatapathDiagram';
import { MipsDatapathDiagram } from './MipsDatapathDiagram';
import { ArmDatapathDiagram } from './ArmDatapathDiagram';

interface SimulatorPanelProps {
  arch: TargetArch;
  archMeta: ArchMetadata;
  listado: AssembledLine[];
  variables: VariableSymbol[];
  defaultInputs?: Record<string, number>;
  cCode?: string;
  cCompileError?: string;
  onGoToCompiler?: () => void;
}

type SourceMode = 'c' | 'asm';

interface NormalizedTraceStep {
  cycle: number;
  pc: number;
  pcHex: string;
  nextPc: number;
  hex: string;
  mnemonic: string;
  asmText: string;
  cLine?: number;
  takeBranch: boolean;
  isHalt: boolean;
  registersBefore: number[];
  registersAfter: number[];
  changedReg: number | null;
  ramAfter: Record<number, number>;
  changedRamAddr: number | null;
  flagsBefore?: CpsrFlags;
  flagsAfter?: CpsrFlags;
}

interface NormalizedTraceResult {
  steps: NormalizedTraceStep[];
  halted: boolean;
  truncated: boolean;
  error?: string;
}

const STEP_SPEEDS = [
  { label: '0.5x', ms: 1200 },
  { label: '1x', ms: 650 },
  { label: '2x', ms: 300 },
  { label: '4x', ms: 110 },
];

const ZERO_FLAGS: CpsrFlags = { N: false, Z: false, C: false, V: false };

function fmtHex32(val: number): string {
  return `0x${(val >>> 0).toString(16).padStart(8, '0')}`;
}

export const SimulatorPanel: React.FC<SimulatorPanelProps> = ({
  arch,
  archMeta,
  listado,
  variables,
  defaultInputs = {},
  cCode = '',
  cCompileError,
  onGoToCompiler,
}) => {
  const [sourceMode, setSourceMode] = useState<SourceMode>('c');
  const [customAsmByArch, setCustomAsmByArch] = useState<Record<TargetArch, string>>(() => ({
    riscv: getDefaultCustomAsm('riscv'),
    mips: getDefaultCustomAsm('mips'),
    arm: getDefaultCustomAsm('arm'),
  }));

  // C input variable values
  const inputVariables = useMemo(
    () => variables.filter((v) => v.isInput),
    [variables]
  );
  const [inputs, setInputs] = useState<Record<string, string>>({});

  // Custom initial RAM & register overrides (works for any code!)
  const [showExtraInit, setShowExtraInit] = useState(false);
  const [customRamInit, setCustomRamInit] = useState<Record<number, number>>({});
  const [customRegInit, setCustomRegInit] = useState<Record<number, number>>({});
  const [newRamAddr, setNewRamAddr] = useState('0');
  const [newRamVal, setNewRamVal] = useState('10');
  const [newRegIdx, setNewRegIdx] = useState('1');
  const [newRegVal, setNewRegVal] = useState('5');

  // Stepper & display state
  // cursor === 0 => initial state (before executing step 0, PC = 0x00)
  // cursor === 1..trace.steps.length => after executing trace.steps[cursor - 1]
  // cursor === trace.steps.length + 1 => full final state from fullSim (when trace truncated)
  const [cursor, setCursor] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speedMs, setSpeedMs] = useState<number>(650);
  const [regFormat, setRegFormat] = useState<'dec' | 'hex'>('dec');

  const asmScrollRef = useRef<HTMLDivElement | null>(null);
  const asmRowRefs = useRef<Record<number, HTMLTableRowElement | null>>({});

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const v of variables) {
      if (v.isInput) {
        const defVal = defaultInputs[v.name] ?? 5;
        next[v.name] = String(defVal);
      }
    }
    setInputs(next);
  }, [variables, defaultInputs]);

  // Reset arch-specific custom register overrides when switching architecture
  useEffect(() => {
    setCustomRegInit({});
    setNewRegIdx(arch === 'arm' ? '0' : arch === 'mips' ? '16' : '10');
  }, [arch]);

  const numericInputs = useMemo(() => {
    const parsedMap: Record<string, number> = {};
    for (const [k, v] of Object.entries(inputs)) {
      const parsed = Number(v);
      parsedMap[k] = Number.isFinite(parsed) ? parsed | 0 : 0;
    }
    return parsedMap;
  }, [inputs]);

  const extraInit = useMemo<ExtraSimInit | undefined>(() => {
    const hasRam = Object.keys(customRamInit).length > 0;
    const hasRegs = Object.keys(customRegInit).length > 0;
    if (!hasRam && !hasRegs) return undefined;
    return {
      ram: hasRam ? customRamInit : undefined,
      regs: hasRegs ? customRegInit : undefined,
    };
  }, [customRamInit, customRegInit]);

  // Parse custom assembly when in 'asm' mode
  const customParse = useMemo(
    () => parseCustomAssembly(customAsmByArch[arch], arch),
    [customAsmByArch, arch]
  );

  const activeListado: AssembledLine[] =
    sourceMode === 'c' ? listado : customParse.ok ? customParse.listado : [];
  const activeVariables: VariableSymbol[] = sourceMode === 'c' ? variables : [];
  const activeInputs: Record<string, number> = sourceMode === 'c' ? numericInputs : {};

  // Full simulation (up to 100k cycles)
  const fullSim = useMemo(() => {
    if (activeListado.length === 0) return null;
    return simulateProgram(
      arch,
      activeListado,
      activeVariables,
      activeInputs,
      100_000,
      extraInit
    );
  }, [arch, activeListado, activeVariables, activeInputs, extraInit]);

  // Unified cycle-by-cycle trace (up to 5,000 steps)
  const trace = useMemo<NormalizedTraceResult>(() => {
    if (activeListado.length === 0) {
      return { steps: [], halted: false, truncated: false };
    }
    if (arch === 'riscv') {
      const t = generateRiscvTrace(activeListado, activeVariables, activeInputs, 5000, extraInit);
      return {
        halted: t.halted,
        truncated: t.truncated,
        error: t.error,
        steps: t.steps.map((s) => ({
          cycle: s.cycle,
          pc: s.pc,
          pcHex: s.pcHex,
          nextPc: s.nextPc,
          hex: s.hex,
          mnemonic: s.mnemonic,
          asmText: s.asmText,
          cLine: s.cLine,
          takeBranch: s.takeBranch,
          isHalt: s.isHalt,
          registersBefore: s.registersBefore,
          registersAfter: s.registersAfter,
          changedReg: s.changedReg,
          ramAfter: s.ramAfter,
          changedRamAddr: s.changedRamAddr,
        })),
      };
    }
    if (arch === 'mips') {
      const t = generateMipsTrace(activeListado, activeVariables, activeInputs, 5000, extraInit);
      return {
        halted: t.halted,
        truncated: t.truncated,
        error: t.error,
        steps: t.steps.map((s) => ({
          cycle: s.cycle,
          pc: s.pc,
          pcHex: s.pcHex,
          nextPc: s.nextPc,
          hex: s.hex,
          mnemonic: s.mnemonic,
          asmText: s.asmText,
          cLine: s.cLine,
          takeBranch: s.takeBranch,
          isHalt: s.isHalt,
          registersBefore: s.registersBefore,
          registersAfter: s.registersAfter,
          changedReg: s.changedReg,
          ramAfter: s.ramAfter,
          changedRamAddr: s.changedRamAddr,
        })),
      };
    }
    const t = generateArmTrace(activeListado, activeVariables, activeInputs, 5000, extraInit);
    return {
      halted: t.halted,
      truncated: t.truncated,
      error: t.error,
      steps: t.steps.map((s) => ({
        cycle: s.cycle,
        pc: s.pc,
        pcHex: s.pcHex,
        nextPc: s.nextPc,
        hex: s.hex,
        mnemonic: s.mnemonic,
        asmText: s.asmText,
        cLine: s.cLine,
        takeBranch: s.takeBranch,
        isHalt: s.isHalt,
        registersBefore: s.registersBefore,
        registersAfter: s.registersAfter,
        changedReg: s.changedReg,
        ramAfter: s.ramAfter,
        changedRamAddr: s.changedRamAddr,
        flagsBefore: s.flagsBefore,
        flagsAfter: s.flagsAfter,
      })),
    };
  }, [arch, activeListado, activeVariables, activeInputs, extraInit]);

  const maxStepCursor = trace.steps.length;
  const fullEndCursor = trace.truncated ? trace.steps.length + 1 : trace.steps.length;

  // Reset stepper whenever code, architecture, inputs or initial state changes
  useEffect(() => {
    setCursor(0);
    setIsPlaying(false);
  }, [arch, sourceMode, activeListado, activeInputs, extraInit]);

  // Auto-step line-by-line timer
  useEffect(() => {
    if (!isPlaying || maxStepCursor === 0) return;
    if (cursor >= maxStepCursor) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setCursor((prev) => Math.min(prev + 1, maxStepCursor));
    }, speedMs);
    return () => window.clearTimeout(timer);
  }, [isPlaying, cursor, speedMs, maxStepCursor]);

  // Compute initial snapshot (for cursor === 0)
  const initialRegs = useMemo(() => {
    const arr = new Array<number>(archMeta.regCount).fill(0);
    if (extraInit?.regs) {
      for (const [k, v] of Object.entries(extraInit.regs)) {
        const r = Number(k);
        if (Number.isInteger(r) && r >= 0 && r < arr.length) {
          if (archMeta.hasZeroReg && r === 0) continue;
          if (arch === 'arm' && r === 15) continue;
          arr[r] = v | 0;
        }
      }
    }
    return arr;
  }, [archMeta.regCount, archMeta.hasZeroReg, arch, extraInit]);

  const initialRam = useMemo(() => {
    const obj: Record<number, number> = {};
    for (const v of activeVariables) {
      obj[v.ramAddr] = (activeInputs[v.name] ?? 0) | 0;
    }
    if (extraInit?.ram) {
      for (const [k, v] of Object.entries(extraInit.ram)) {
        const addr = Number(k);
        if (Number.isFinite(addr)) obj[addr | 0] = v | 0;
      }
    }
    return obj;
  }, [activeVariables, activeInputs, extraInit]);

  // Derive current live architectural snapshot from cursor
  const isFullTruncatedView = trace.truncated && cursor > maxStepCursor && fullSim !== null;
  const executedStep: NormalizedTraceStep | null =
    !isFullTruncatedView && cursor > 0 && cursor <= trace.steps.length
      ? trace.steps[cursor - 1]
      : null;

  const currentRegs: number[] = isFullTruncatedView
    ? Array.from(fullSim!.registers)
    : executedStep
    ? executedStep.registersAfter
    : initialRegs;

  const prevRegs: number[] | null = executedStep ? executedStep.registersBefore : null;
  const changedReg: number | null = executedStep ? executedStep.changedReg : null;

  const currentRam: Record<number, number> = useMemo(() => {
    if (isFullTruncatedView && fullSim) {
      const obj: Record<number, number> = {};
      fullSim.ram.forEach((v, k) => {
        obj[k] = v;
      });
      return obj;
    }
    return executedStep ? executedStep.ramAfter : initialRam;
  }, [isFullTruncatedView, fullSim, executedStep, initialRam]);

  const changedRamAddr: number | null = executedStep ? executedStep.changedRamAddr : null;

  const currentFlags: CpsrFlags | undefined = archMeta.hasCpsrFlags
    ? isFullTruncatedView
      ? fullSim?.flags ?? ZERO_FLAGS
      : executedStep
      ? executedStep.flagsAfter ?? ZERO_FLAGS
      : ZERO_FLAGS
    : undefined;

  const prevFlags: CpsrFlags | undefined =
    archMeta.hasCpsrFlags && executedStep ? executedStep.flagsBefore : undefined;

  const isAtProgramEnd =
    isFullTruncatedView ||
    (cursor > 0 &&
      cursor === maxStepCursor &&
      (trace.halted || Boolean(executedStep?.isHalt) || Boolean(trace.error)));

  const currentNextPc: number | null = isFullTruncatedView
    ? fullSim?.pc ?? null
    : executedStep
    ? executedStep.isHalt
      ? executedStep.pc
      : executedStep.nextPc
    : activeListado.length > 0
    ? activeListado[0].pc
    : null;

  // Smoothly scroll the active PC row inside the assembly container without moving window scroll
  useEffect(() => {
    const targetPc = executedStep ? executedStep.pc : currentNextPc;
    if (targetPc === null) return;
    const container = asmScrollRef.current;
    const row = asmRowRefs.current[targetPc];
    if (!container || !row) return;
    const rowTop = row.offsetTop;
    const rowBottom = rowTop + row.offsetHeight;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    if (rowTop < viewTop + 32 || rowBottom > viewBottom - 24) {
      container.scrollTo({
        top: Math.max(0, rowTop - container.clientHeight / 3),
        behavior: 'smooth',
      });
    }
  }, [cursor, executedStep, currentNextPc]);

  const regToVarName = useMemo(() => {
    const map = new Map<number, string>();
    for (const v of activeVariables) {
      map.set(v.reg, v.name);
    }
    return map;
  }, [activeVariables]);

  const ramToVarName = useMemo(() => {
    const map = new Map<number, string>();
    for (const v of activeVariables) {
      map.set(v.ramAddr, v.name);
    }
    return map;
  }, [activeVariables]);

  const sortedRamEntries = useMemo(() => {
    return Object.entries(currentRam)
      .map(([k, v]) => [Number(k), v] as [number, number])
      .sort((a, b) => a[0] - b[0]);
  }, [currentRam]);

  const cLinesArray = useMemo(() => cCode.split(/\r?\n/), [cCode]);
  const activeCLineNumber =
    sourceMode === 'c'
      ? executedStep?.cLine ??
        (currentNextPc !== null
          ? activeListado.find((l) => l.pc === currentNextPc)?.cLine
          : undefined)
      : undefined;
  const activeCLineText =
    activeCLineNumber !== undefined ? cLinesArray[activeCLineNumber - 1]?.trim() : undefined;

  // Handlers
  const handleStepForward = () => {
    setIsPlaying(false);
    setCursor((prev) => {
      if (prev < maxStepCursor) return prev + 1;
      if (trace.truncated && prev === maxStepCursor) return fullEndCursor;
      return prev;
    });
  };

  const handleStepBackward = () => {
    setIsPlaying(false);
    setCursor((prev) => {
      if (prev > maxStepCursor) return maxStepCursor;
      return Math.max(0, prev - 1);
    });
  };

  const handleRunComplete = () => {
    setIsPlaying(false);
    setCursor(fullEndCursor);
  };

  const handleResetExecution = () => {
    setIsPlaying(false);
    setCursor(0);
  };

  const handleTogglePlay = () => {
    if (maxStepCursor === 0) return;
    if (cursor >= maxStepCursor) {
      setCursor(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((p) => !p);
    }
  };

  const handleResetInputs = () => {
    const reset: Record<string, string> = {};
    for (const v of inputVariables) {
      reset[v.name] = String(defaultInputs[v.name] ?? 5);
    }
    setInputs(reset);
  };

  const handleAddRamInit = () => {
    const rawAddr = Number(newRamAddr);
    const val = Number(newRamVal);
    if (!Number.isFinite(rawAddr) || !Number.isFinite(val)) return;
    const aligned = Math.max(0, Math.floor(rawAddr / 4) * 4);
    setCustomRamInit((prev) => ({ ...prev, [aligned]: val | 0 }));
    setNewRamAddr(String(aligned + 4));
  };

  const handleAddRegInit = () => {
    const r = Number(newRegIdx);
    const val = Number(newRegVal);
    if (!Number.isInteger(r) || !Number.isFinite(val)) return;
    if (r < 0 || r >= archMeta.regCount) return;
    if (archMeta.hasZeroReg && r === 0) return;
    if (arch === 'arm' && r === 15) return;
    setCustomRegInit((prev) => ({ ...prev, [r]: val | 0 }));
  };

  const handleImportFromC = () => {
    if (listado.length === 0) return;
    setCustomAsmByArch((prev) => ({
      ...prev,
      [arch]: formatListadoToEditableAsm(listado),
    }));
  };

  const varRegSet = useMemo(() => new Set(archMeta.varRegs), [archMeta.varRegs]);

  const formatRegValue = (val: number) =>
    regFormat === 'hex' ? fmtHex32(val) : String(val);

  const diagramStepIdx =
    cursor > 0 && trace.steps.length > 0
      ? Math.min(cursor - 1, trace.steps.length - 1)
      : 0;

  return (
    <div className="space-y-6">
      {/* Main Interactive Simulator Card */}
      <div className="bg-[#1c1e21] border border-[#272a2e] rounded-[4px] overflow-hidden">
        {/* Header + Code Source Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#272a2e] bg-[#121317]">
          <div className="flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)] shrink-0" />
            <Cpu className="w-4 h-4 text-[#878c99] shrink-0" />
            <div>
              <h2 className="text-[14px] font-mono font-medium text-[#e5e7eb]">
                Simulador Interactivo Paso a Paso — {archMeta.name}
              </h2>
              <p className="text-[12px] text-[#878c99]">
                Ejecuta línea por línea, instrucción por instrucción o completo sobre código C compilado o ensamblador/hex libre
              </p>
            </div>
          </div>

          {/* Code Source Switcher */}
          <div className="flex items-center rounded-[4px] bg-[#1c1e21] p-1 border border-[#272a2e] text-[12px] font-mono">
            <button
              type="button"
              onClick={() => setSourceMode('c')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] transition-colors ${
                sourceMode === 'c'
                  ? 'bg-[#121317] text-[var(--accent)] border border-[#3b3e45] font-semibold'
                  : 'text-[#878c99] hover:text-[#e5e7eb]'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Código C Compilado</span>
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('asm')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] transition-colors ${
                sourceMode === 'asm'
                  ? 'bg-[#121317] text-[var(--accent)] border border-[#3b3e45] font-semibold'
                  : 'text-[#878c99] hover:text-[#e5e7eb]'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Ensamblador / Hex Libre</span>
            </button>
          </div>
        </div>

        {/* Custom Assembly / Hex Editor (visible in 'asm' mode) */}
        {sourceMode === 'asm' && (
          <div className="p-4 border-b border-[#272a2e] bg-[#121317]/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-[12px] text-[#878c99]">
                <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>
                  Editor {archMeta.shortName} libre (soporta etiquetas, comentarios, pseudoinstrucciones y palabras Hex de 32b)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                {listado.length > 0 && (
                  <button
                    type="button"
                    onClick={handleImportFromC}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#d7d9dd] hover:border-[var(--accent-border)] hover:text-[var(--accent)] transition-colors"
                  >
                    <Download className="w-3 h-3" />
                    <span>Importar ensamblador del Código C</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setCustomAsmByArch((prev) => ({
                      ...prev,
                      [arch]: getDefaultCustomAsm(arch),
                    }))
                  }
                  className="flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#878c99] hover:text-[#e5e7eb] transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Cargar ejemplo ASM</span>
                </button>
              </div>
            </div>

            <textarea
              value={customAsmByArch[arch]}
              onChange={(e) =>
                setCustomAsmByArch((prev) => ({ ...prev, [arch]: e.target.value }))
              }
              spellCheck={false}
              rows={7}
              placeholder={`Escribe instrucciones ${archMeta.shortName} o palabras hexadecimales (ej. 0x00500093)...`}
              className="w-full p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] focus:border-[var(--accent-border)] focus:outline-none font-mono text-[12px] sm:text-[13px] text-[#e5e7eb] leading-relaxed resize-y"
            />

            {!customParse.ok && customParse.errores.length > 0 && (
              <div className="p-3 rounded-[4px] bg-[#121317] border border-[#f43f5e]/40 space-y-1 font-mono text-[12px]">
                {customParse.errores.map((err, i) => (
                  <div key={i} className="flex items-start gap-2 text-[#f43f5e]">
                    <AlertOctagon className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span>
                      Línea {err.linea}: {err.mensaje}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Notice if C code has compile errors in 'c' mode */}
        {sourceMode === 'c' && cCompileError && (
          <div className="p-6 text-center space-y-3 font-mono bg-[#121317]/60">
            <p className="text-[#f43f5e] text-[14px] font-semibold">
              El código en C actual tiene errores de compilación en {archMeta.shortName}.
            </p>
            <p className="text-[#878c99] text-[12px] max-w-[600px] mx-auto">
              {cCompileError}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {onGoToCompiler && (
                <button
                  type="button"
                  onClick={onGoToCompiler}
                  className="px-3.5 py-1.5 rounded-[4px] bg-[var(--accent)] text-[#121317] font-semibold text-[12px]"
                >
                  Ir al Editor C
                </button>
              )}
              <button
                type="button"
                onClick={() => setSourceMode('asm')}
                className="px-3.5 py-1.5 rounded-[4px] bg-[#1c1e21] border border-[#3b3e45] text-[#e5e7eb] hover:border-[var(--accent)] text-[12px]"
              >
                Simular en Ensamblador / Hex Libre
              </button>
            </div>
          </div>
        )}

        {/* Active Execution Toolbar + Debugger Grid */}
        {activeListado.length > 0 && !(sourceMode === 'c' && cCompileError) && (
          <>
            {/* Step-by-Step Execution Control Bar */}
            <div className="px-4 py-3 border-b border-[#272a2e] bg-[#121317] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                {/* Transport Buttons */}
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px]">
                  <button
                    type="button"
                    onClick={handleResetExecution}
                    disabled={cursor === 0 && !isPlaying}
                    title="Reiniciar al estado inicial (PC = 0x00)"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#d7d9dd] hover:border-[#3b3e45] disabled:opacity-40 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reiniciar</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleStepBackward}
                    disabled={cursor === 0}
                    title="Retroceder 1 instrucción"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#d7d9dd] hover:border-[#3b3e45] disabled:opacity-40 transition-colors"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Anterior</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleStepForward}
                    disabled={cursor >= fullEndCursor}
                    title="Ejecutar 1 instrucción (línea por línea)"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[var(--accent)] text-[#121317] font-semibold hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    <span>Siguiente Instrucción</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    disabled={maxStepCursor === 0}
                    title="Ejecución automática línea por línea"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] border font-medium transition-colors ${
                      isPlaying
                        ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                        : 'bg-[#1c1e21] border-[#3b3e45] text-[#e5e7eb] hover:border-[var(--accent-border)]'
                    }`}
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5 fill-current" />
                        <span>Pausar</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current text-[var(--accent)]" />
                        <span>Línea por línea</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleRunComplete}
                    disabled={cursor >= fullEndCursor}
                    title="Ejecutar todo el programa hasta el final"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[#1c1e21] border border-[var(--accent-border)] text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40 font-medium transition-colors"
                  >
                    <FastForward className="w-3.5 h-3.5" />
                    <span>Ejecutar Completo</span>
                  </button>

                  {/* Speed Pills */}
                  <div className="flex items-center gap-0.5 bg-[#1c1e21] p-0.5 rounded-[4px] border border-[#272a2e] ml-0.5">
                    {STEP_SPEEDS.map((sp) => (
                      <button
                        key={sp.label}
                        type="button"
                        onClick={() => setSpeedMs(sp.ms)}
                        className={`px-2 py-1 rounded-[3px] text-[11px] transition-colors ${
                          speedMs === sp.ms
                            ? 'bg-[#121317] text-[var(--accent)] border border-[#3b3e45] font-semibold'
                            : 'text-[#878c99] hover:text-[#e5e7eb]'
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Execution Status & CPSR */}
                <div className="flex flex-wrap items-center gap-2 font-mono text-[12px]">
                  <span className="px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#e5e7eb]">
                    Paso{' '}
                    <strong className="text-[var(--accent)]">
                      {isFullTruncatedView ? fullSim?.stepsExecuted ?? cursor : cursor}
                    </strong>{' '}
                    / {fullSim ? fullSim.stepsExecuted : maxStepCursor}
                  </span>

                  {currentNextPc !== null && (
                    <span className="px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#9c9af2]">
                      PC: 0x{(currentNextPc >>> 0).toString(16).padStart(2, '0')}
                    </span>
                  )}

                  {currentFlags && (
                    <div className="flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e]">
                      <span className="text-[#878c99] text-[11px] mr-0.5">CPSR:</span>
                      {(['N', 'Z', 'C', 'V'] as const).map((flag) => {
                        const active = currentFlags[flag];
                        const flipped = prevFlags !== undefined && prevFlags[flag] !== active;
                        return (
                          <span
                            key={flag}
                            className={`px-1.5 py-0.5 rounded-[3px] border text-[10px] font-bold transition-colors ${
                              flipped
                                ? 'bg-[var(--accent)] border-[var(--accent)] text-[#121317]'
                                : active
                                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                                : 'bg-[#121317] border-[#272a2e] text-[#878c99]'
                            }`}
                          >
                            {flag}={active ? '1' : '0'}
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {cursor === 0 ? (
                    <span className="px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#878c99]">
                      Listo para iniciar
                    </span>
                  ) : trace.error && !isFullTruncatedView && cursor === maxStepCursor ? (
                    <span className="flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#f43f5e]/40 text-[#f43f5e]">
                      <AlertOctagon className="w-3.5 h-3.5" />
                      {trace.error}
                    </span>
                  ) : fullSim?.infiniteLoopDetected && isFullTruncatedView ? (
                    <span className="flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#d9f07c]/40 text-[#d9f07c]">
                      <AlertOctagon className="w-3.5 h-3.5" />
                      &gt;100k ciclos (posible bucle)
                    </span>
                  ) : isAtProgramEnd ? (
                    <span className="flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-semibold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Programa finalizado
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[var(--accent-border)] text-[var(--accent)]">
                      Ejecutando...
                    </span>
                  )}
                </div>
              </div>

              {/* Progress Scrubber + Last Executed Summary */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 border-t border-[#272a2e]">
                <div className="flex items-center gap-2.5 flex-1">
                  <span className="font-mono text-[11px] text-[#878c99] shrink-0">
                    Línea de tiempo:
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={maxStepCursor}
                    value={Math.min(cursor, maxStepCursor)}
                    onChange={(e) => {
                      setIsPlaying(false);
                      setCursor(Number(e.target.value));
                    }}
                    className="w-full accent-[var(--accent)] cursor-pointer"
                  />
                </div>

                {executedStep ? (
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] shrink-0">
                    <span className="text-[#878c99]">Última ejecutada:</span>
                    <span className="px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[var(--accent-border)] text-[var(--accent)] font-semibold">
                      {executedStep.pcHex}: {executedStep.asmText}
                    </span>
                    {changedReg !== null && prevRegs && (
                      <span className="px-2 py-0.5 rounded-[4px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-semibold">
                        {archMeta.formatReg(changedReg)}: {prevRegs[changedReg]} →{' '}
                        {currentRegs[changedReg]}
                      </span>
                    )}
                    {changedRamAddr !== null && (
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#9c9af2]/15 border border-[#9c9af2]/40 text-[#9c9af2] font-semibold">
                        RAM[{changedRamAddr}] = {currentRam[changedRamAddr]}
                      </span>
                    )}
                  </div>
                ) : isFullTruncatedView ? (
                  <span className="font-mono text-[11px] text-[#d9f07c]">
                    Mostrando estado final completo tras {fullSim?.stepsExecuted} ciclos (la traza paso a paso cubre los primeros 5,000 ciclos).
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-[#878c99]">
                    Presiona <strong className="text-[#e5e7eb]">Siguiente Instrucción</strong> para ejecutar paso a paso o{' '}
                    <strong className="text-[#e5e7eb]">Ejecutar Completo</strong>.
                  </span>
                )}
              </div>
            </div>

            {/* Optional Initial Inputs + Custom RAM / Register Setup Bar */}
            <div className="px-4 py-3 border-b border-[#272a2e] bg-[#1c1e21] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  {sourceMode === 'c' && inputVariables.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-[#878c99] flex items-center gap-1">
                        <Database className="w-3.5 h-3.5 text-[#d9f07c]" />
                        Entradas RAM:
                      </span>
                      {inputVariables.map((v) => (
                        <label
                          key={v.name}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[4px] bg-[#121317] border border-[#272a2e] font-mono text-[12px]"
                        >
                          <span className="text-[var(--accent)] font-semibold">{v.name}</span>
                          <span className="text-[#878c99] text-[10px]">
                            (RAM[{v.ramAddr}])
                          </span>
                          <input
                            type="number"
                            value={inputs[v.name] ?? '0'}
                            onChange={(e) =>
                              setInputs((prev) => ({ ...prev, [v.name]: e.target.value }))
                            }
                            className="w-20 px-1.5 py-0.5 rounded-[3px] bg-[#1c1e21] border border-[#272a2e] focus:border-[var(--accent-border)] focus:outline-none text-right text-[#e5e7eb]"
                          />
                        </label>
                      ))}
                      <button
                        type="button"
                        onClick={handleResetInputs}
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-[#878c99] hover:text-[#e5e7eb] px-2 py-1 rounded-[4px] border border-[#272a2e] bg-[#121317]"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restaurar
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setShowExtraInit((s) => !s)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#878c99] hover:text-[#e5e7eb] px-2.5 py-1 rounded-[4px] bg-[#121317] border border-[#272a2e] transition-colors"
                >
                  <SlidersHorizontal className="w-3 h-3 text-[var(--accent)]" />
                  <span>
                    Configurar RAM / Registros Iniciales
                    {extraInit
                      ? ` (${Object.keys(customRamInit).length + Object.keys(customRegInit).length})`
                      : ''}
                  </span>
                  {showExtraInit ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showExtraInit && (
                <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-[12px]">
                  {/* Custom Initial RAM */}
                  <div className="space-y-2">
                    <div className="text-[11px] uppercase tracking-wider text-[#878c99]">
                      Celdas RAM Iniciales (múltiplos de 4)
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[#878c99]">Dir:</span>
                      <input
                        type="number"
                        step={4}
                        min={0}
                        value={newRamAddr}
                        onChange={(e) => setNewRamAddr(e.target.value)}
                        className="w-20 px-2 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#e5e7eb]"
                      />
                      <span className="text-[#878c99]">Valor:</span>
                      <input
                        type="number"
                        value={newRamVal}
                        onChange={(e) => setNewRamVal(e.target.value)}
                        className="w-24 px-2 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#e5e7eb]"
                      />
                      <button
                        type="button"
                        onClick={handleAddRamInit}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-semibold"
                      >
                        <Plus className="w-3 h-3" />
                        Fijar
                      </button>
                    </div>
                    {Object.keys(customRamInit).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {Object.entries(customRamInit).map(([addr, val]) => (
                          <span
                            key={addr}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#3b3e45] text-[#e5e7eb] text-[11px]"
                          >
                            RAM[{addr}] = {val}
                            <button
                              type="button"
                              onClick={() =>
                                setCustomRamInit((prev) => {
                                  const copy = { ...prev };
                                  delete copy[Number(addr)];
                                  return copy;
                                })
                              }
                              className="text-[#878c99] hover:text-[#f43f5e]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Custom Initial Registers */}
                  <div className="space-y-2">
                    <div className="text-[11px] uppercase tracking-wider text-[#878c99]">
                      Registros Iniciales (antes del paso 1)
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={newRegIdx}
                        onChange={(e) => setNewRegIdx(e.target.value)}
                        className="px-2 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#e5e7eb]"
                      >
                        {Array.from({ length: archMeta.regCount }, (_, idx) => idx)
                          .filter((idx) => !(archMeta.hasZeroReg && idx === 0) && !(arch === 'arm' && idx === 15))
                          .map((idx) => (
                            <option key={idx} value={idx} className="bg-[#121317]">
                              {archMeta.formatRegBankLabel(idx)}
                            </option>
                          ))}
                      </select>
                      <span className="text-[#878c99]">Valor:</span>
                      <input
                        type="number"
                        value={newRegVal}
                        onChange={(e) => setNewRegVal(e.target.value)}
                        className="w-24 px-2 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#e5e7eb]"
                      />
                      <button
                        type="button"
                        onClick={handleAddRegInit}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-semibold"
                      >
                        <Plus className="w-3 h-3" />
                        Fijar
                      </button>
                    </div>
                    {Object.keys(customRegInit).length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {Object.entries(customRegInit).map(([reg, val]) => (
                          <span
                            key={reg}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#3b3e45] text-[#e5e7eb] text-[11px]"
                          >
                            {archMeta.formatReg(Number(reg))} = {val}
                            <button
                              type="button"
                              onClick={() =>
                                setCustomRegInit((prev) => {
                                  const copy = { ...prev };
                                  delete copy[Number(reg)];
                                  return copy;
                                })
                              }
                              className="text-[#878c99] hover:text-[#f43f5e]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Main 2-Column Live Debugger Grid */}
            <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left Column: Line-by-Line Assembly Execution Tracker */}
              <div className="lg:col-span-5 flex flex-col space-y-2.5 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-mono uppercase tracking-wider text-[#878c99]">
                    Ensamblador Línea por Línea ({activeListado.length} inst.)
                  </span>
                  <div className="flex items-center gap-2 font-mono text-[10px]">
                    <span className="inline-flex items-center gap-1 text-[var(--accent)]">
                      <span className="w-2 h-2 rounded-full bg-[var(--accent)]" />
                      Ejecutada
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#9c9af2]">
                      <span className="w-2 h-2 rounded-full bg-[#9c9af2]" />
                      Próxima PC
                    </span>
                  </div>
                </div>

                {/* Active C Source Line Preview (when running compiled C) */}
                {activeCLineNumber !== undefined && activeCLineText && (
                  <div className="px-3 py-2 rounded-[4px] bg-[#121317] border border-[#9c9af2]/30 font-mono text-[12px] flex items-center gap-2 overflow-x-auto">
                    <span className="px-1.5 py-0.5 rounded-[3px] bg-[#9c9af2]/15 text-[#9c9af2] text-[10px] font-bold shrink-0">
                      C L{activeCLineNumber}
                    </span>
                    <code className="text-[#e5e7eb] truncate">{activeCLineText}</code>
                  </div>
                )}

                {/* Scrollable Assembly Table */}
                <div
                  ref={asmScrollRef}
                  className="max-h-[430px] overflow-y-auto rounded-[4px] bg-[#121317] border border-[#272a2e]"
                >
                  <table className="w-full text-left border-collapse font-mono text-[12px]">
                    <thead className="sticky top-0 z-10 bg-[#121317] border-b border-[#272a2e] text-[10px] uppercase text-[#878c99]">
                      <tr>
                        <th className="py-2 px-2 w-[48px]">PC</th>
                        <th className="py-2 px-2">Instrucción</th>
                        <th className="py-2 px-2 text-right">Hex / Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#272a2e]/60">
                      {activeListado.map((line) => {
                        const isExecuted =
                          !isFullTruncatedView && executedStep?.pc === line.pc;
                        const isNextPc =
                          !isAtProgramEnd && currentNextPc === line.pc;

                        return (
                          <tr
                            key={line.pc}
                            ref={(el) => {
                              asmRowRefs.current[line.pc] = el;
                            }}
                            className={`transition-colors ${
                              isExecuted
                                ? 'bg-[var(--accent-soft)]'
                                : isNextPc
                                ? 'bg-[#9c9af2]/10'
                                : 'hover:bg-[#1c1e21]/70'
                            }`}
                          >
                            <td className="py-1.5 px-2 align-top whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                <span
                                  className={`text-[11px] font-semibold ${
                                    isExecuted
                                      ? 'text-[var(--accent)]'
                                      : isNextPc
                                      ? 'text-[#9c9af2]'
                                      : 'text-[#878c99]'
                                  }`}
                                >
                                  {line.pcHex}
                                </span>
                              </div>
                            </td>
                            <td className="py-1.5 px-2 align-top">
                              {line.labels.length > 0 && (
                                <div className="text-[10px] text-[#d9f07c] font-semibold mb-0.5">
                                  {line.labels.map((l) => `${l}:`).join(' ')}
                                </div>
                              )}
                              <div
                                className={`whitespace-pre ${
                                  isExecuted
                                    ? 'text-[#e5e7eb] font-semibold'
                                    : isNextPc
                                    ? 'text-[#e5e7eb]'
                                    : 'text-[#d7d9dd]'
                                }`}
                              >
                                {line.asmText}
                              </div>
                            </td>
                            <td className="py-1.5 px-2 align-top text-right whitespace-nowrap">
                              <div className="text-[10px] text-[#878c99]">0x{line.hex}</div>
                              <div className="flex items-center justify-end gap-1 mt-0.5">
                                {isExecuted && (
                                  <span className="px-1.5 py-0.2 rounded-[3px] bg-[var(--accent)] text-[#121317] text-[9px] font-bold">
                                    {executedStep?.isHalt
                                      ? 'FIN'
                                      : executedStep?.takeBranch
                                      ? '↳ SALTO'
                                      : '✓ EXEC'}
                                  </span>
                                )}
                                {isNextPc && (
                                  <span className="px-1.5 py-0.2 rounded-[3px] bg-[#9c9af2]/20 border border-[#9c9af2]/50 text-[#9c9af2] text-[9px] font-bold">
                                    ▶ PC
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Right Column: Live Register Bank + Variables & RAM */}
              <div className="lg:col-span-7 space-y-4 min-w-0">
                {/* Live Register Bank */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-mono uppercase tracking-wider text-[#878c99]">
                      Banco de Registros en Vivo ({archMeta.regCount} registros)
                    </span>
                    <div className="flex items-center gap-1 rounded-[4px] bg-[#121317] p-0.5 border border-[#272a2e] font-mono text-[11px]">
                      <button
                        type="button"
                        onClick={() => setRegFormat('dec')}
                        className={`px-2 py-0.5 rounded-[3px] transition-colors ${
                          regFormat === 'dec'
                            ? 'bg-[#1c1e21] text-[var(--accent)] font-semibold'
                            : 'text-[#878c99] hover:text-[#e5e7eb]'
                        }`}
                      >
                        Decimal
                      </button>
                      <button
                        type="button"
                        onClick={() => setRegFormat('hex')}
                        className={`px-2 py-0.5 rounded-[3px] transition-colors ${
                          regFormat === 'hex'
                            ? 'bg-[#1c1e21] text-[var(--accent)] font-semibold'
                            : 'text-[#878c99] hover:text-[#e5e7eb]'
                        }`}
                      >
                        Hex
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[11px]">
                    {currentRegs.map((val, idx) => {
                      const isChanged = changedReg === idx;
                      const isNonZero = val !== 0;
                      const isVarReg = varRegSet.has(idx);
                      const varName = regToVarName.get(idx);
                      const regLabel = archMeta.formatRegBankLabel(idx);
                      const prevVal = prevRegs ? prevRegs[idx] : val;

                      return (
                        <div
                          key={idx}
                          className={`p-2 rounded-[4px] border transition-all ${
                            isChanged
                              ? 'bg-[var(--accent-soft)] border-[var(--accent)] shadow-[0_0_12px_var(--accent-soft)]'
                              : isNonZero
                              ? 'bg-[#121317] border-[#3b3e45]'
                              : 'bg-[#121317] border-[#272a2e]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px]">
                            <span
                              className={`font-bold truncate ${
                                isChanged
                                  ? 'text-[var(--accent)]'
                                  : isNonZero
                                  ? 'text-[#e5e7eb]'
                                  : 'text-[#878c99]'
                              }`}
                            >
                              {regLabel}
                            </span>
                            {varName ? (
                              <span className="px-1 rounded-[3px] bg-[#9c9af2]/15 text-[#9c9af2] text-[9px] font-semibold truncate max-w-[68px]">
                                {varName}
                              </span>
                            ) : isVarReg ? (
                              <span className="text-[#878c99]/60 text-[9px]">var</span>
                            ) : null}
                          </div>

                          <div
                            className={`font-semibold truncate mt-1 text-[12px] ${
                              isChanged
                                ? 'text-[var(--accent)]'
                                : isNonZero
                                ? 'text-[var(--accent)]'
                                : 'text-[#878c99]'
                            }`}
                          >
                            {formatRegValue(val)}
                          </div>

                          {isChanged && (
                            <div className="text-[9px] text-[#e5e7eb] mt-0.5 truncate">
                              {prevVal} → {val}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Live C Variables (when in C mode and variables exist) */}
                {activeVariables.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-[#272a2e]">
                    <span className="text-[12px] font-mono uppercase tracking-wider text-[#878c99] block">
                      Variables C en Tiempo Real (Registro y RAM)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 font-mono">
                      {activeVariables.map((v) => {
                        const liveRegVal = currentRegs[v.reg] ?? 0;
                        const liveRamVal = currentRam[v.ramAddr] ?? 0;
                        const regUpdated = changedReg === v.reg;
                        const ramUpdated = changedRamAddr === v.ramAddr;
                        const displayRegVal =
                          v.varType === 'unsigned' ? String(liveRegVal >>> 0) : String(liveRegVal);
                        const displayRamVal =
                          v.varType === 'unsigned' ? String(liveRamVal >>> 0) : String(liveRamVal);

                        return (
                          <div
                            key={v.name}
                            className={`p-2.5 rounded-[4px] border transition-colors ${
                              regUpdated || ramUpdated
                                ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                                : 'bg-[#121317] border-[#272a2e]'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[11px] text-[#878c99] mb-1">
                              <span>
                                <strong className="text-[#e5e7eb]">{v.name}</strong> (
                                {v.regName ?? archMeta.formatReg(v.reg)})
                              </span>
                              <span className="px-1.5 py-0.2 rounded-[3px] bg-[#1c1e21] text-[#9c9af2] border border-[#272a2e] text-[10px]">
                                RAM[{v.ramAddr}]
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-2">
                              <div>
                                <div className="text-[10px] text-[#878c99]">Registro</div>
                                <div className="text-[16px] font-bold text-[var(--accent)]">
                                  {displayRegVal}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-[10px] text-[#878c99]">RAM</div>
                                <div
                                  className={`text-[14px] font-semibold ${
                                    ramUpdated ? 'text-[var(--accent)]' : 'text-[#d7d9dd]'
                                  }`}
                                >
                                  {displayRamVal}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Live Data Memory (RAM) Table */}
                <div className="space-y-2 pt-2 border-t border-[#272a2e]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-mono uppercase tracking-wider text-[#878c99] flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5 text-[#9c9af2]" />
                      Memoria de Datos (RAM) en Vivo
                    </span>
                    <span className="text-[11px] font-mono text-[#878c99]">
                      {sortedRamEntries.length} palabra(s) activa(s)
                    </span>
                  </div>

                  {sortedRamEntries.length === 0 ? (
                    <div className="p-3 rounded-[4px] bg-[#121317] border border-[#272a2e] text-[12px] font-mono text-[#878c99]">
                      Aún no se han escrito palabras en la RAM. Ejecuta una instrucción SW/STR o configura celdas iniciales arriba.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 font-mono text-[11px]">
                      {sortedRamEntries.map(([addr, val]) => {
                        const isUpdated = changedRamAddr === addr;
                        const mappedVar = ramToVarName.get(addr);
                        return (
                          <div
                            key={addr}
                            className={`p-2 rounded-[4px] border transition-all ${
                              isUpdated
                                ? 'bg-[#9c9af2]/15 border-[#9c9af2] shadow-[0_0_10px_rgba(156,154,242,0.2)]'
                                : 'bg-[#121317] border-[#272a2e]'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[10px]">
                              <span className="text-[#9c9af2] font-bold">RAM[{addr}]</span>
                              {mappedVar && (
                                <span className="text-[#878c99] truncate max-w-[60px]">
                                  {mappedVar}
                                </span>
                              )}
                            </div>
                            <div
                              className={`text-[14px] font-bold mt-0.5 ${
                                isUpdated ? 'text-[var(--accent)]' : 'text-[#e5e7eb]'
                              }`}
                            >
                              {val}
                            </div>
                            <div className="text-[10px] text-[#878c99]">{fmtHex32(val)}</div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Interactive Processor Datapath Diagram (synchronized with step cursor!) */}
      {activeListado.length > 0 && !(sourceMode === 'c' && cCompileError) && arch === 'riscv' && (
        <RiscvDatapathDiagram
          listado={activeListado}
          variables={activeVariables}
          numericInputs={activeInputs}
          extraInit={extraInit}
          externalStepIdx={diagramStepIdx}
          onStepIdxChange={(idx) => {
            setIsPlaying(false);
            setCursor(idx + 1);
          }}
        />
      )}
      {activeListado.length > 0 && !(sourceMode === 'c' && cCompileError) && arch === 'mips' && (
        <MipsDatapathDiagram
          listado={activeListado}
          variables={activeVariables}
          numericInputs={activeInputs}
          extraInit={extraInit}
          externalStepIdx={diagramStepIdx}
          onStepIdxChange={(idx) => {
            setIsPlaying(false);
            setCursor(idx + 1);
          }}
        />
      )}
      {activeListado.length > 0 && !(sourceMode === 'c' && cCompileError) && arch === 'arm' && (
        <ArmDatapathDiagram
          listado={activeListado}
          variables={activeVariables}
          numericInputs={activeInputs}
          extraInit={extraInit}
          externalStepIdx={diagramStepIdx}
          onStepIdxChange={(idx) => {
            setIsPlaying(false);
            setCursor(idx + 1);
          }}
        />
      )}
    </div>
  );
};
