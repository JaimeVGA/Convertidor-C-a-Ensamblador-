import React, { useEffect, useMemo, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronsLeft,
  ChevronsRight,
  Cpu,
  Activity,
  GitBranch,
  Info,
} from 'lucide-react';
import {
  ArmBlockId,
  ArmTraceStep,
  formatArmReg,
  generateArmTrace,
} from '../compiler/arm/trace';
import { VariableSymbol } from '../compiler/semantic';
import type { AssembledLine, ExtraSimInit } from '../compiler/types';

interface ArmDatapathDiagramProps {
  listado: AssembledLine[];
  variables: VariableSymbol[];
  numericInputs: Record<string, number>;
  extraInit?: ExtraSimInit;
  externalStepIdx?: number;
  onStepIdxChange?: (idx: number) => void;
}

const SPEEDS = [
  { label: '0.5x', ms: 1400 },
  { label: '1x', ms: 800 },
  { label: '2x', ms: 350 },
  { label: '4x', ms: 140 },
];

function fmtHex32(val: number): string {
  return `0x${(val >>> 0).toString(16).padStart(8, '0')}`;
}

function fmtShortHex(val: number): string {
  const u = val >>> 0;
  if (u <= 0xffff && val >= 0) return `0x${u.toString(16).padStart(2, '0')}`;
  if (val < 0 && val >= -256) return `${val}`;
  return `0x${u.toString(16).padStart(8, '0')}`;
}

interface BlockDetails {
  title: string;
  unit: string;
  role: string;
  inputs: { name: string; value: string }[];
  outputs: { name: string; value: string }[];
}

function getBlockDetails(block: ArmBlockId, step: ArmTraceStep): BlockDetails {
  switch (block) {
    case 'PC':
      return {
        title: 'PC — Program Counter (R15)',
        unit: 'Registro de PC (32 bits)',
        role: 'Dirección actual de ejecución en ARM32; avanza +4 normalmente o salta a PC+8+(imm24<<2).',
        inputs: [{ name: 'next_pc(31:0)', value: fmtHex32(step.nextPc) }],
        outputs: [{ name: 'PC(31:0)', value: fmtHex32(step.pc) }],
      };
    case 'PC4':
      return {
        title: 'Sumador PC + 4',
        unit: 'Adder (+4)',
        role: 'Calcula la dirección secuencial de la siguiente palabra de 32 bits.',
        inputs: [{ name: 'PC(31:0)', value: fmtHex32(step.pc) }],
        outputs: [{ name: 'PC+4(31:0)', value: fmtHex32(step.pcPlus4) }],
      };
    case 'PC8':
      return {
        title: 'Sumador PC + 8 (Pipeline ARM)',
        unit: 'Adder (+8)',
        role: 'En ARM32 los saltos se calculan respecto a PC + 8 bytes (dos instrucciones por delante).',
        inputs: [{ name: 'PC+4', value: fmtHex32(step.pcPlus4) }],
        outputs: [{ name: 'PC+8(31:0)', value: fmtHex32(step.pcPlus8) }],
      };
    case 'IMEM':
      return {
        title: 'IMEM — Memoria de Instrucciones',
        unit: 'instruction_memory (ROM)',
        role: 'Entrega la instrucción A32 de 32 bits en la dirección del PC.',
        inputs: [{ name: 'addr(31:0)', value: `${fmtHex32(step.pc)} (ROM #${step.pc / 4})` }],
        outputs: [{ name: 'Instr(31:0)', value: `0x${step.hex} (${step.asmText})` }],
      };
    case 'CTRL':
      return {
        title: 'Unidad de Control ARM32',
        unit: 'Decoder (cond + op + cmd)',
        role: 'Extrae cond[31:28], clase y comando ALU para generar las señales de control del datapath.',
        inputs: [
          { name: 'cond[31:28]', value: `${step.condName} (0x${step.cond.toString(16)})` },
          { name: 'Instrucción', value: `${step.mnemonic} (Tipo ${step.tipo})` },
        ],
        outputs: [
          { name: 'ALUOp', value: step.control.aluControlLabel },
          { name: 'RegWrite / MemWrite', value: `${step.control.regWrite} / ${step.control.memWrite}` },
          { name: 'ALUSrc / MemToReg', value: `${step.control.aluSrc} / ${step.control.memToReg}` },
          { name: 'FlagWrite / Branch / RegSrc1', value: `${step.control.flagWrite} / ${step.control.branch} / ${step.control.regSrc1}` },
        ],
      };
    case 'REGSRC1':
      return {
        title: 'Mux RegSrc1 (Rm vs Rd)',
        unit: 'mux2to1_4bit',
        role: 'Para STR (RegSrc1=1) selecciona Rd[15:12] como dato a escribir en RAM; para el resto lee Rm[3:0].',
        inputs: [
          { name: '0: Rm[3:0]', value: formatArmReg(step.rm) },
          { name: '1: Rd[15:12] (STR)', value: formatArmReg(step.rd) },
          { name: 'sel = RegSrc1', value: String(step.control.regSrc1) },
        ],
        outputs: [{ name: 'RA2', value: formatArmReg(step.ra2) }],
      };
    case 'REGFILE':
      return {
        title: 'Banco de Registros (R0..R15)',
        unit: 'Register File (16 x 32-bit)',
        role: 'Lee Rn/Rm y escribe en Rd cuando RegWrite=1. R12 actúa como base (0) de la RAM.',
        inputs: [
          { name: 'RA1 = Rn', value: formatArmReg(step.ra1) },
          { name: 'RA2', value: formatArmReg(step.ra2) },
          { name: 'WA3 = Rd', value: formatArmReg(step.rd) },
          { name: 'WD3 / RegWrite', value: `${step.writeBackData} / we=${step.control.regWrite}` },
        ],
        outputs: [
          { name: 'RD1(31:0)', value: `${step.rd1} (${fmtHex32(step.rd1)})` },
          { name: 'RD2(31:0)', value: `${step.rd2} (${fmtHex32(step.rd2)})` },
        ],
      };
    case 'EXT':
      return {
        title: 'Extensor de Inmediatos ARM32',
        unit: `Extend (${step.control.immSrc})`,
        role: 'Decodifica el inmediato rotado de 8 bits (ALU), offset de 12 bits (LDR/STR) o imm24 con signo (Branch).',
        inputs: [{ name: 'Formato', value: step.control.immSrc }],
        outputs: [{ name: 'ExtImm(31:0)', value: `${step.extImm} (${fmtHex32(step.extImm)})` }],
      };
    case 'SHIFTER':
      return {
        title: 'Barrel Shifter (LSL / LSR / ASR)',
        unit: 'Shifter Combinacional',
        role: 'Desplaza el operando por shamt inmediato (LSL/LSR/ASR #imm) o por registro (LSL/LSR/ASR Rs).',
        inputs: [
          { name: 'Valor', value: `${step.rd1} (${fmtHex32(step.rd1)})` },
          { name: 'Cantidad', value: step.control.immSrc === 'shamt' ? `#${step.imm}` : `${step.rd2 & 0x1f} (Rs)` },
        ],
        outputs: [{ name: 'Shifted(31:0)', value: `${step.shiftedVal} (${fmtHex32(step.shiftedVal)})` }],
      };
    case 'ALUSRC':
      return {
        title: 'Mux ALUSrc (RD2 vs ExtImm)',
        unit: 'mux2to1_32bit',
        role: 'Selecciona entre operando en registro o el inmediato decodificado hacia la entrada B de la ALU.',
        inputs: [
          { name: '0: RD2/Shifted', value: `${step.useShifter ? step.shiftedVal : step.rd2}` },
          { name: '1: ExtImm', value: `${step.extImm}` },
          { name: 'sel = ALUSrc', value: String(step.control.aluSrc) },
        ],
        outputs: [{ name: 'SrcB(31:0)', value: `${step.srcB} (${fmtHex32(step.srcB)})` }],
      };
    case 'ALU':
      return {
        title: 'ALU de 32 bits (ARM32)',
        unit: 'Arithmetic Logic Unit',
        role: 'Ejecuta ADD, SUB, RSB, AND, ORR, EOR, MOV, MVN, CMP y cálculo de direcciones LDR/STR.',
        inputs: [
          { name: 'SrcA (RD1)', value: `${step.rd1} (${fmtHex32(step.rd1)})` },
          { name: 'SrcB', value: `${step.srcB} (${fmtHex32(step.srcB)})` },
          { name: 'Op', value: step.control.aluControlLabel },
        ],
        outputs: [{ name: 'ALUResult(31:0)', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` }],
      };
    case 'CPSR':
      return {
        title: 'CPSR — Banderas de Estado (N, Z, C, V)',
        unit: 'Current Program Status Register',
        role: 'Almacena N (negativo), Z (cero), C (sin préstamo en resta) y V (overflow) actualizadas por CMP.',
        inputs: [{ name: 'FlagWrite (CMP)', value: String(step.control.flagWrite) }],
        outputs: [
          {
            name: 'N Z C V',
            value: `N=${step.flagsAfter.N ? 1 : 0} Z=${step.flagsAfter.Z ? 1 : 0} C=${step.flagsAfter.C ? 1 : 0} V=${step.flagsAfter.V ? 1 : 0}`,
          },
        ],
      };
    case 'COND':
      return {
        title: 'Lógica de Condición (Cond Logic)',
        unit: 'Condition Check B{cond}',
        role: 'Evalúa la condición cond[31:28] (EQ, NE, LT, GE, GT, LE, LO, HS, HI, LS, AL) frente a CPSR.',
        inputs: [
          { name: 'cond / Branch', value: `${step.condName} / ${step.control.branch}` },
          {
            name: 'CPSR (entrada)',
            value: `N=${step.flagsBefore.N ? 1 : 0} Z=${step.flagsBefore.Z ? 1 : 0} C=${step.flagsBefore.C ? 1 : 0} V=${step.flagsBefore.V ? 1 : 0}`,
          },
        ],
        outputs: [{ name: 'PCSrc (TakeBranch)', value: step.takeBranch ? '1 (Salta)' : '0 (No salta)' }],
      };
    case 'BR_ADD':
      return {
        title: 'Sumador de Salto (PC+8 + imm24<<2)',
        unit: 'Branch Target Adder',
        role: 'Calcula la dirección destino del salto relativa a PC + 8 bytes.',
        inputs: [
          { name: 'PC+8', value: fmtHex32(step.pcPlus8) },
          { name: 'imm24 << 2', value: `${(step.imm << 2) >= 0 ? '+' : ''}${step.imm << 2} bytes` },
        ],
        outputs: [{ name: 'BranchTarget(31:0)', value: fmtHex32(step.branchTarget) }],
      };
    case 'PCSRC':
      return {
        title: 'Mux PCSrc (PC+4 vs BranchTarget)',
        unit: 'mux2to1_32bit',
        role: 'Elige el siguiente PC entre flujo secuencial (PC+4) o salto condicional tomado (BranchTarget).',
        inputs: [
          { name: '0: PC+4', value: fmtHex32(step.pcPlus4) },
          { name: '1: BranchTarget', value: fmtHex32(step.branchTarget) },
          { name: 'sel = TakeBranch', value: step.takeBranch ? '1' : '0' },
        ],
        outputs: [{ name: 'next_pc(31:0)', value: fmtHex32(step.nextPc) }],
      };
    case 'DMEM':
      return {
        title: 'Memoria de Datos (RAM)',
        unit: 'Data Memory (32-bit)',
        role: 'Lee palabras (LDR) o escribe Rd en [R12 + offset] cuando MemWrite = 1 (STR).',
        inputs: [
          { name: 'Address = ALUResult', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` },
          { name: 'WriteData = RD2', value: `${step.rd2} (${fmtHex32(step.rd2)})` },
          { name: 'MemWrite', value: String(step.control.memWrite) },
        ],
        outputs: [{ name: 'ReadData(31:0)', value: `${step.readData} (${fmtHex32(step.readData)})` }],
      };
    case 'MEMTOREG':
      return {
        title: 'Mux MemToReg (Write-Back)',
        unit: 'mux2to1_32bit',
        role: 'Selecciona si el valor que regresa a Rd viene de ALU/Shifter o de la Memoria de datos (LDR).',
        inputs: [
          { name: '0: ALUResult', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` },
          { name: '1: ReadData', value: `${step.readData} (${fmtHex32(step.readData)})` },
          { name: 'sel = MemToReg', value: String(step.control.memToReg) },
        ],
        outputs: [{ name: 'WriteBackData', value: `${step.writeBackData} (${fmtHex32(step.writeBackData)})` }],
      };
  }
}

export const ArmDatapathDiagram: React.FC<ArmDatapathDiagramProps> = ({
  listado,
  variables,
  numericInputs,
  extraInit,
  externalStepIdx,
  onStepIdxChange,
}) => {
  const trace = useMemo(
    () => generateArmTrace(listado, variables, numericInputs, 5000, extraInit),
    [listado, variables, numericInputs, extraInit]
  );

  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(800);
  const [selectedBlock, setSelectedBlock] = useState<ArmBlockId>('ALU');

  const setSyncedStep = (next: number) => {
    const clamped = Math.max(0, Math.min(next, Math.max(0, trace.steps.length - 1)));
    setStepIdx(clamped);
    onStepIdxChange?.(clamped);
  };

  useEffect(() => {
    setStepIdx(0);
    setIsPlaying(false);
  }, [trace]);

  useEffect(() => {
    if (externalStepIdx !== undefined) {
      setIsPlaying(false);
      setStepIdx(Math.max(0, Math.min(externalStepIdx, Math.max(0, trace.steps.length - 1))));
    }
  }, [externalStepIdx, trace.steps.length]);

  useEffect(() => {
    if (!isPlaying || trace.steps.length === 0) return;
    if (stepIdx >= trace.steps.length - 1) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      const next = Math.min(stepIdx + 1, trace.steps.length - 1);
      setStepIdx(next);
      onStepIdxChange?.(next);
    }, speedMs);
    return () => window.clearTimeout(timer);
  }, [isPlaying, stepIdx, speedMs, trace.steps.length, onStepIdxChange]);

  if (trace.steps.length === 0) return null;

  const safeIdx = Math.min(stepIdx, trace.steps.length - 1);
  const step = trace.steps[safeIdx];
  const blockInfo = getBlockDetails(selectedBlock, step);
  const activeSet = new Set<ArmBlockId>(step.activeBlocks);

  const wireDataClass = (active: boolean) =>
    active ? 'stroke-[var(--accent)] datapath-wire-active' : 'stroke-[#272a2e]';

  const wireCtrlClass = (active: boolean) =>
    active ? 'stroke-[#9c9af2] datapath-wire-active' : 'stroke-[#272a2e]';

  const wireBranchCtrlClass = (active: boolean) =>
    active ? 'stroke-[#fa3abf] datapath-wire-active' : 'stroke-[#272a2e]';

  const blockBoxProps = (id: ArmBlockId) => {
    const isActive = activeSet.has(id);
    const isSelected = selectedBlock === id;
    return {
      onClick: () => setSelectedBlock(id),
      className: 'cursor-pointer transition-all',
      fill: isSelected ? '#23272e' : '#1c1e21',
      stroke: isSelected ? 'var(--accent)' : isActive ? '#4e545e' : '#272a2e',
      strokeWidth: isSelected ? 2 : 1.2,
    };
  };

  const tagFill = (id: ArmBlockId) =>
    selectedBlock === id ? 'var(--accent)' : activeSet.has(id) ? '#e5e7eb' : '#6b7280';

  const subFill = (id: ArmBlockId) =>
    activeSet.has(id) ? '#d8b4fe' : '#525866';

  return (
    <div className="bg-[#1c1e21] border border-[#272a2e] rounded-[4px] overflow-hidden">
      {/* Header & Playback */}
      <div className="px-4 py-3 border-b border-[#272a2e] bg-[#121317] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)]" />
            <Activity className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h2 className="text-[14px] font-mono font-medium text-[#e5e7eb]">
                Flujo de Datos Interactivo — Procesador ARM32 (A32 + CPSR)
              </h2>
              <p className="text-[12px] text-[#878c99]">
                Haz clic en cualquier bloque del esquema o reproduce paso a paso para seguir R0..R15, Barrel Shifter y banderas CPSR
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[12px]">
            <span className="px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#e5e7eb]">
              Ciclo <strong className="text-[var(--accent)]">{safeIdx + 1}</strong> / {trace.steps.length}
              {trace.truncated ? ' (límite 5000)' : ''}
            </span>
            <span className="px-2.5 py-1 rounded-[4px] bg-[#1c1e21] border border-[var(--accent-border)] text-[var(--accent)] font-semibold">
              {step.pcHex}: {step.asmText}
            </span>
            {step.cLine !== undefined && (
              <span className="px-2 py-1 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#9c9af2]">
                C línea {step.cLine}
              </span>
            )}
            {step.isHalt && (
              <span className="px-2 py-1 rounded-[4px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] font-semibold">
                FIN (HALT)
              </span>
            )}
          </div>
        </div>

        {/* Transport */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px]">
            <button
              onClick={() => {
                setIsPlaying(false);
                setSyncedStep(0);
              }}
              disabled={safeIdx === 0}
              title="Ir al inicio"
              className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#d7d9dd] hover:border-[#3b3e45] disabled:opacity-40 transition-colors"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setIsPlaying(false);
                setSyncedStep(safeIdx - 1);
              }}
              disabled={safeIdx === 0}
              title="Ciclo anterior"
              className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#d7d9dd] hover:border-[#3b3e45] disabled:opacity-40 transition-colors"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              onClick={() => {
                if (safeIdx >= trace.steps.length - 1) {
                  setSyncedStep(0);
                  setIsPlaying(true);
                } else {
                  setIsPlaying((p) => !p);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[4px] bg-[var(--accent)] text-[#121317] font-semibold hover:bg-[var(--accent-hover)] transition-colors"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>Pausar</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>{safeIdx >= trace.steps.length - 1 ? 'Repetir' : 'Reproducir'}</span>
                </>
              )}
            </button>

            <button
              onClick={() => {
                setIsPlaying(false);
                setSyncedStep(safeIdx + 1);
              }}
              disabled={safeIdx >= trace.steps.length - 1}
              title="Siguiente ciclo"
              className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#d7d9dd] hover:border-[#3b3e45] disabled:opacity-40 transition-colors"
            >
              <SkipForward className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setIsPlaying(false);
                setSyncedStep(trace.steps.length - 1);
              }}
              disabled={safeIdx >= trace.steps.length - 1}
              title="Ir al final"
              className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#d7d9dd] hover:border-[#3b3e45] disabled:opacity-40 transition-colors"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-1 ml-1 bg-[#1c1e21] p-0.5 rounded-[4px] border border-[#272a2e]">
              {SPEEDS.map((sp) => (
                <button
                  key={sp.label}
                  onClick={() => setSpeedMs(sp.ms)}
                  className={`px-2 py-0.5 rounded-[4px] text-[11px] transition-colors ${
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

          <div className="flex items-center gap-3 flex-1 md:max-w-[380px]">
            <span className="text-[11px] font-mono text-[#878c99] shrink-0">Ciclo:</span>
            <input
              type="range"
              min={0}
              max={Math.max(0, trace.steps.length - 1)}
              value={safeIdx}
              onChange={(e) => {
                setIsPlaying(false);
                setSyncedStep(Number(e.target.value));
              }}
              className="w-full accent-[#c084fc] cursor-pointer"
            />
          </div>
        </div>

        {/* Control Signals + Live CPSR Flags Strip */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#272a2e] text-[11px] font-mono">
          <span className="text-[#878c99] mr-1">Control ARM32:</span>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#9c9af2]/30 text-[#9c9af2]">
            {step.control.aluControlLabel}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.regWrite ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            RegWrite={step.control.regWrite}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.aluSrc ? 'bg-[#9c9af2]/15 border-[#9c9af2]/40 text-[#9c9af2]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            ALUSrc={step.control.aluSrc}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.memWrite ? 'bg-[#e888f8]/15 border-[#e888f8]/40 text-[#e888f8]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            MemWrite={step.control.memWrite}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.memToReg ? 'bg-[#d9f07c]/15 border-[#d9f07c]/40 text-[#d9f07c]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            MemToReg={step.control.memToReg}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.flagWrite ? 'bg-[#fa3abf]/15 border-[#fa3abf]/40 text-[#fa3abf]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            FlagWrite={step.control.flagWrite}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.branch ? 'bg-[#fa3abf]/15 border-[#fa3abf]/40 text-[#fa3abf]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            Branch={step.control.branch}
          </span>

          {/* CPSR flags after this cycle */}
          <span className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e]">
            <span className="text-[#878c99] mr-0.5">CPSR:</span>
            {(['N', 'Z', 'C', 'V'] as const).map((f) => (
              <span
                key={f}
                className={
                  step.flagsAfter[f] ? 'text-[var(--accent)] font-bold' : 'text-[#6b7280]'
                }
              >
                {f}={step.flagsAfter[f] ? 1 : 0}
              </span>
            ))}
          </span>

          {step.useBranchPath && (
            <span className={`px-2 py-0.5 rounded-[4px] border font-semibold inline-flex items-center gap-1 ${step.takeBranch ? 'bg-[#fa3abf]/15 border-[#fa3abf]/50 text-[#fa3abf]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
              <GitBranch className="w-3 h-3" />
              {step.takeBranch ? `${step.condName} TOMADO` : `${step.condName} NO tomado`}
            </span>
          )}
        </div>
      </div>

      {/* Interactive SVG ARM32 Datapath */}
      <div className="bg-[#121317] p-2 sm:p-4 overflow-x-auto">
        <svg
          viewBox="0 0 1160 650"
          className="w-full min-w-[820px] h-auto select-none font-mono"
          role="img"
          aria-label="Diagrama interactivo del procesador ARM32"
        >
          <defs>
            <marker id="arm-arrow-accent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#c084fc" />
            </marker>
            <marker id="arm-arrow-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#fa3abf" />
            </marker>
          </defs>

          <pattern id="arm-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#1c1e21" strokeWidth="1" />
          </pattern>
          <rect x="0" y="0" width="1160" height="650" fill="url(#arm-grid)" />

          {/* ================= DATA BUSES ================= */}
          <g fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            {/* PC -> IMEM & PC4 */}
            <path d="M 92 170 L 114 170 L 114 106 L 136 106" className={wireDataClass(true)} markerEnd="url(#arm-arrow-accent)" />
            <path d="M 114 170 L 114 274 L 136 274" className={wireDataClass(true)} markerEnd="url(#arm-arrow-accent)" />

            {/* PC4 -> PC8 & PCSRC.d0 */}
            <path d="M 174 300 L 174 326" className={wireDataClass(step.useBranchPath)} />
            <path d="M 136 274 L 106 274 L 106 462 L 196 462" className={wireDataClass(!step.takeBranch)} />

            {/* PC8 -> BR_ADD */}
            <path d="M 212 352 L 284 352 L 284 468 L 314 468" className={wireDataClass(step.useBranchPath)} />

            {/* PCSRC -> PC */}
            <path d="M 196 482 L 48 482 L 48 228" className={wireDataClass(true)} markerEnd="url(#arm-arrow-accent)" />

            {/* IMEM -> Vertical Spine x=276 */}
            <path d="M 250 106 L 276 106 L 276 492" className={wireDataClass(true)} />
            {/* Spine -> CTRL */}
            <path d="M 276 106 L 314 106" className={wireDataClass(true)} />
            {/* Spine -> REGFILE RA1 (Rn) */}
            <path d="M 276 196 L 428 196" className={wireDataClass(!step.useBranchPath)} />
            {/* Spine -> REGSRC1 d0 (Rm), d1 (Rd) */}
            <path d="M 276 220 L 314 220" className={wireDataClass(!step.useBranchPath && !step.useMemWrite)} />
            <path d="M 276 244 L 314 244" className={wireDataClass(step.useMemWrite)} />
            {/* Spine -> REGFILE WA3 (Rd) */}
            <path d="M 276 266 L 428 266" className={wireDataClass(step.useWriteback)} />
            {/* Spine -> EXT */}
            <path d="M 276 378 L 314 378" className={wireDataClass(step.useImmPath || step.useBranchPath || step.useMemRead || step.useMemWrite)} />

            {/* REGSRC1 -> REGFILE RA2 */}
            <path d="M 392 234 L 428 234" className={wireDataClass(!step.useBranchPath)} />

            {/* REGFILE RD1 -> ALU.A & SHIFTER */}
            <path d="M 562 206 L 722 206" className={wireDataClass(!step.useBranchPath)} markerEnd={!step.useBranchPath ? 'url(#arm-arrow-accent)' : undefined} />
            <path d="M 580 206 L 580 318 L 522 318 L 522 334" className={wireDataClass(step.useShifter)} />

            {/* REGFILE RD2 -> ALUSRC.d0, SHIFTER, DMEM.WD */}
            <path d="M 562 272 L 612 272" className={wireDataClass(!step.useBranchPath && !step.useImmPath && !step.useShifter)} />
            <path d="M 594 272 L 594 358 L 574 358" className={wireDataClass(step.useShifter && step.control.immSrc !== 'shamt')} />
            <path d="M 594 272 L 594 420 L 854 420 L 854 282 L 876 282" className={wireDataClass(step.useMemWrite)} />

            {/* EXT -> ALUSRC.d1, SHIFTER, BR_ADD */}
            <path d="M 432 378 L 452 378 L 452 302 L 612 302" className={wireDataClass(step.useImmPath || step.useMemRead || step.useMemWrite)} />
            <path d="M 432 378 L 472 378" className={wireDataClass(step.useShifter)} />
            <path d="M 374 410 L 374 452" className={wireDataClass(step.useBranchPath)} />

            {/* SHIFTER -> ALUSRC / ALU */}
            <path d="M 574 364 L 598 364 L 598 286 L 612 286" className={wireDataClass(step.useShifter)} />

            {/* ALUSRC -> ALU.B */}
            <path d="M 686 276 L 722 276" className={wireDataClass(!step.useBranchPath)} markerEnd={!step.useBranchPath ? 'url(#arm-arrow-accent)' : undefined} />

            {/* ALU -> DMEM.Addr & MEMTOREG.d0 */}
            <path d="M 824 234 L 876 234" className={wireDataClass(step.useMemRead || step.useMemWrite)} />
            <path d="M 852 234 L 852 162 L 1018 162 L 1018 206 L 1040 206" className={wireDataClass(step.useWriteback && step.control.memToReg === 0)} />

            {/* BR_ADD -> PCSRC.d1 */}
            <path d="M 314 494 L 272 494" className={wireDataClass(step.takeBranch)} />

            {/* DMEM -> MEMTOREG.d1 */}
            <path d="M 992 252 L 1040 252" className={wireDataClass(step.useMemRead)} />

            {/* MEMTOREG -> Top Rail -> REGFILE WD3 */}
            <path d="M 1116 226 L 1138 226 L 1138 30 L 410 30 L 410 288 L 428 288" className={wireDataClass(step.useWriteback)} markerEnd={step.useWriteback ? 'url(#arm-arrow-accent)' : undefined} />
          </g>

          {/* ================= CONTROL & CPSR WIRES ================= */}
          <g fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            {/* CTRL -> RegSrc1 */}
            <path d="M 354 168 L 354 206" className={wireCtrlClass(step.control.regSrc1 === 1)} />
            {/* CTRL -> RegWrite */}
            <path d="M 456 92 L 494 92 L 494 178" className={wireCtrlClass(step.control.regWrite === 1)} />
            {/* CTRL -> ALUSrc */}
            <path d="M 456 108 L 648 108 L 648 244" className={wireCtrlClass(step.control.aluSrc === 1)} />
            {/* CTRL -> MemWrite */}
            <path d="M 456 124 L 934 124 L 934 206" className={wireCtrlClass(step.control.memWrite === 1)} />
            {/* CTRL -> MemToReg */}
            <path d="M 456 140 L 1078 140 L 1078 184" className={wireCtrlClass(step.control.memToReg === 1)} />
            {/* CTRL -> FlagWrite -> CPSR & ALU -> CPSR */}
            <path d="M 456 156 L 750 156 L 750 178" className={wireCtrlClass(true)} />
            <path d="M 772 290 L 772 334" className={wireBranchCtrlClass(step.control.flagWrite === 1)} />

            {/* CPSR -> COND, CTRL.Branch -> COND, COND -> PCSRC.sel */}
            <path d="M 772 396 L 772 484 L 682 484" className={wireBranchCtrlClass(step.useBranchPath)} />
            <path d="M 456 156 L 626 156 L 626 452" className={wireBranchCtrlClass(step.useBranchPath)} />
            <path d="M 570 502 L 462 502 L 462 544 L 234 544 L 234 520" className={wireBranchCtrlClass(step.takeBranch)} markerEnd={step.takeBranch ? 'url(#arm-arrow-pink)' : undefined} />
          </g>

          {/* ================= BLOCKS ================= */}
          {/* PC */}
          <g onClick={() => setSelectedBlock('PC')} className="cursor-pointer">
            <rect x="18" y="132" width="74" height="96" rx="4" {...blockBoxProps('PC')} />
            <text x="55" y="152" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('PC')}>PC</text>
            <text x="55" y="168" textAnchor="middle" fontSize="9" fill={subFill('PC')}>R15 (32b)</text>
            <text x="55" y="196" textAnchor="middle" fontSize="10" fill="var(--accent)">{step.pcHex}</text>
          </g>

          {/* IMEM */}
          <g onClick={() => setSelectedBlock('IMEM')} className="cursor-pointer">
            <rect x="136" y="72" width="114" height="68" rx="4" {...blockBoxProps('IMEM')} />
            <text x="193" y="90" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('IMEM')}>IMEM</text>
            <text x="193" y="104" textAnchor="middle" fontSize="9" fill={subFill('IMEM')}>Inst. Memory</text>
            <text x="193" y="125" textAnchor="middle" fontSize="10" fill="var(--accent)">0x{step.hex}</text>
          </g>

          {/* PC4 */}
          <g onClick={() => setSelectedBlock('PC4')} className="cursor-pointer">
            <rect x="136" y="248" width="76" height="52" rx="4" {...blockBoxProps('PC4')} />
            <text x="174" y="268" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('PC4')}>PC + 4</text>
            <text x="174" y="286" textAnchor="middle" fontSize="9.5" fill="var(--accent)">{fmtShortHex(step.pcPlus4)}</text>
          </g>

          {/* PC8 */}
          <g onClick={() => setSelectedBlock('PC8')} className="cursor-pointer">
            <rect x="136" y="326" width="76" height="52" rx="4" {...blockBoxProps('PC8')} />
            <text x="174" y="346" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('PC8')}>PC + 8</text>
            <text x="174" y="364" textAnchor="middle" fontSize="9.5" fill={step.useBranchPath ? 'var(--accent)' : '#6b7280'}>
              {fmtShortHex(step.pcPlus8)}
            </text>
          </g>

          {/* CTRL */}
          <g onClick={() => setSelectedBlock('CTRL')} className="cursor-pointer">
            <rect x="314" y="58" width="142" height="110" rx="4" {...blockBoxProps('CTRL')} />
            <text x="385" y="78" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('CTRL')}>Control Unit</text>
            <text x="385" y="94" textAnchor="middle" fontSize="9" fill={subFill('CTRL')}>cond={step.condName} · Tipo {step.tipo}</text>
            <text x="385" y="116" textAnchor="middle" fontSize="10" fill="#9c9af2">{step.control.aluControlLabel}</text>
            <text x="385" y="136" textAnchor="middle" fontSize="8.5" fill="#d7d9dd">
              rw={step.control.regWrite} as={step.control.aluSrc} fw={step.control.flagWrite}
            </text>
            <text x="385" y="152" textAnchor="middle" fontSize="8.5" fill="#878c99">
              mw={step.control.memWrite} m2r={step.control.memToReg} br={step.control.branch}
            </text>
          </g>

          {/* REGSRC1 */}
          <g onClick={() => setSelectedBlock('REGSRC1')} className="cursor-pointer">
            <rect x="314" y="206" width="78" height="58" rx="4" {...blockBoxProps('REGSRC1')} />
            <text x="353" y="224" textAnchor="middle" fontSize="10" fontWeight="700" fill={tagFill('REGSRC1')}>RegSrc1</text>
            <text x="353" y="240" textAnchor="middle" fontSize="9.5" fill="#d9f07c">{formatArmReg(step.ra2)}</text>
            <text x="353" y="255" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.regSrc1}</text>
          </g>

          {/* REGFILE */}
          <g onClick={() => setSelectedBlock('REGFILE')} className="cursor-pointer">
            <rect x="428" y="178" width="134" height="132" rx="4" {...blockBoxProps('REGFILE')} />
            <text x="495" y="198" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('REGFILE')}>Register File</text>
            <text x="495" y="213" textAnchor="middle" fontSize="9" fill={subFill('REGFILE')}>R0..R15 (32b)</text>
            <text x="436" y="199" fontSize="8.5" fill="#878c99">RA1:{formatArmReg(step.ra1)}</text>
            <text x="436" y="238" fontSize="8.5" fill="#878c99">RA2:{formatArmReg(step.ra2)}</text>
            <text x="436" y="268" fontSize="8.5" fill="#878c99">WA3:{formatArmReg(step.rd)}</text>
            <text x="436" y="292" fontSize="8.5" fill="#878c99">WD3 (we={step.control.regWrite})</text>
            <text x="554" y="216" textAnchor="end" fontSize="9" fill="#d9f07c">RD1:{step.rd1}</text>
            <text x="554" y="276" textAnchor="end" fontSize="9" fill="#d9f07c">RD2:{step.rd2}</text>
          </g>

          {/* EXT */}
          <g onClick={() => setSelectedBlock('EXT')} className="cursor-pointer">
            <rect x="314" y="346" width="118" height="64" rx="4" {...blockBoxProps('EXT')} />
            <text x="373" y="364" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('EXT')}>Imm Extend</text>
            <text x="373" y="380" textAnchor="middle" fontSize="9" fill={subFill('EXT')}>{step.control.immSrc}</text>
            <text x="373" y="398" textAnchor="middle" fontSize="9.5" fill={step.useImmPath || step.useBranchPath || step.useMemRead || step.useMemWrite ? 'var(--accent)' : '#6b7280'}>
              {step.useImmPath || step.useBranchPath || step.useMemRead || step.useMemWrite ? step.extImm : '—'}
            </text>
          </g>

          {/* SHIFTER */}
          <g onClick={() => setSelectedBlock('SHIFTER')} className="cursor-pointer">
            <rect x="472" y="334" width="102" height="60" rx="4" {...blockBoxProps('SHIFTER')} />
            <text x="523" y="352" textAnchor="middle" fontSize="10" fontWeight="700" fill={tagFill('SHIFTER')}>Barrel Shifter</text>
            <text x="523" y="368" textAnchor="middle" fontSize="8.5" fill={subFill('SHIFTER')}>LSL / LSR / ASR</text>
            <text x="523" y="384" textAnchor="middle" fontSize="9.5" fill={step.useShifter ? 'var(--accent)' : '#6b7280'}>
              {step.useShifter ? fmtShortHex(step.shiftedVal) : 'Bypass'}
            </text>
          </g>

          {/* ALUSRC */}
          <g onClick={() => setSelectedBlock('ALUSRC')} className="cursor-pointer">
            <rect x="612" y="244" width="74" height="74" rx="4" {...blockBoxProps('ALUSRC')} />
            <text x="649" y="264" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('ALUSRC')}>ALUSrc</text>
            <text x="649" y="284" textAnchor="middle" fontSize="9.5" fill="var(--accent)">{fmtShortHex(step.srcB)}</text>
            <text x="649" y="304" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.aluSrc}</text>
          </g>

          {/* ALU */}
          <g onClick={() => setSelectedBlock('ALU')} className="cursor-pointer">
            <rect x="722" y="178" width="102" height="112" rx="4" {...blockBoxProps('ALU')} />
            <text x="773" y="198" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('ALU')}>ALU 32-bit</text>
            <text x="773" y="216" textAnchor="middle" fontSize="9.5" fill="#9c9af2">{step.control.aluControlLabel}</text>
            <text x="773" y="244" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--accent)">
              {fmtShortHex(step.aluResult)}
            </text>
            <text x="773" y="268" textAnchor="middle" fontSize="8.5" fill={step.control.flagWrite ? '#fa3abf' : '#878c99'}>
              FlagWrite={step.control.flagWrite}
            </text>
          </g>

          {/* CPSR */}
          <g onClick={() => setSelectedBlock('CPSR')} className="cursor-pointer">
            <rect x="722" y="334" width="102" height="62" rx="4" {...blockBoxProps('CPSR')} />
            <text x="773" y="352" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('CPSR')}>CPSR</text>
            <text x="773" y="366" textAnchor="middle" fontSize="8.5" fill={subFill('CPSR')}>Estado NZCV</text>
            <text x="773" y="384" textAnchor="middle" fontSize="9.5" fill="#fa3abf">
              {step.flagsAfter.N ? 'N' : 'n'} {step.flagsAfter.Z ? 'Z' : 'z'} {step.flagsAfter.C ? 'C' : 'c'} {step.flagsAfter.V ? 'V' : 'v'}
            </text>
          </g>

          {/* COND */}
          <g onClick={() => setSelectedBlock('COND')} className="cursor-pointer">
            <rect x="570" y="452" width="112" height="64" rx="4" {...blockBoxProps('COND')} />
            <text x="626" y="470" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('COND')}>Cond Logic</text>
            <text x="626" y="486" textAnchor="middle" fontSize="9" fill="#9c9af2">cond: {step.condName}</text>
            <text x="626" y="504" textAnchor="middle" fontSize="9.5" fill={step.takeBranch ? '#fa3abf' : '#878c99'}>
              {step.useBranchPath ? (step.takeBranch ? 'TOMADO' : 'NO tomado') : '—'}
            </text>
          </g>

          {/* BR_ADD */}
          <g onClick={() => setSelectedBlock('BR_ADD')} className="cursor-pointer">
            <rect x="314" y="452" width="116" height="62" rx="4" {...blockBoxProps('BR_ADD')} />
            <text x="372" y="470" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('BR_ADD')}>Branch Add</text>
            <text x="372" y="484" textAnchor="middle" fontSize="8.5" fill={subFill('BR_ADD')}>PC+8 + imm&lt;&lt;2</text>
            <text x="372" y="502" textAnchor="middle" fontSize="9.5" fill={step.useBranchPath ? 'var(--accent)' : '#6b7280'}>
              {step.useBranchPath ? fmtShortHex(step.branchTarget) : '—'}
            </text>
          </g>

          {/* PCSRC */}
          <g onClick={() => setSelectedBlock('PCSRC')} className="cursor-pointer">
            <rect x="196" y="446" width="76" height="74" rx="4" {...blockBoxProps('PCSRC')} />
            <text x="234" y="466" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('PCSRC')}>PCSrc</text>
            <text x="234" y="488" textAnchor="middle" fontSize="9.5" fill="var(--accent)">{fmtShortHex(step.nextPc)}</text>
            <text x="234" y="508" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.takeBranch ? 1 : 0}</text>
          </g>

          {/* DMEM */}
          <g onClick={() => setSelectedBlock('DMEM')} className="cursor-pointer">
            <rect x="876" y="206" width="116" height="104" rx="4" {...blockBoxProps('DMEM')} />
            <text x="934" y="226" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('DMEM')}>Data Memory</text>
            <text x="934" y="242" textAnchor="middle" fontSize="9" fill={subFill('DMEM')}>RAM (LDR / STR)</text>
            <text x="934" y="266" textAnchor="middle" fontSize="9.5" fill={step.useMemRead || step.useMemWrite ? 'var(--accent)' : '#6b7280'}>
              {step.useMemRead
                ? `LDR → ${step.readData}`
                : step.useMemWrite
                ? `STR [${step.aluResult}]=${step.rd2}`
                : 'Inactiva'}
            </text>
            <text x="934" y="292" textAnchor="middle" fontSize="8.5" fill="#878c99">MemWrite={step.control.memWrite}</text>
          </g>

          {/* MEMTOREG */}
          <g onClick={() => setSelectedBlock('MEMTOREG')} className="cursor-pointer">
            <rect x="1040" y="184" width="76" height="82" rx="4" {...blockBoxProps('MEMTOREG')} />
            <text x="1078" y="204" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('MEMTOREG')}>MemToReg</text>
            <text x="1078" y="228" textAnchor="middle" fontSize="9.5" fill={step.useWriteback ? 'var(--accent)' : '#6b7280'}>
              {step.useWriteback ? fmtShortHex(step.writeBackData) : '—'}
            </text>
            <text x="1078" y="250" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.memToReg}</text>
          </g>

          {/* Floating Wire Labels */}
          <text x="666" y="22" fontSize="9.5" fill={step.useWriteback ? 'var(--accent)' : '#6b7280'}>
            WriteBackData(31:0) = {fmtShortHex(step.writeBackData)}
          </text>
          <text x="62" y="502" fontSize="9.5" fill="var(--accent)">
            next_pc = {fmtShortHex(step.nextPc)}
          </text>
        </svg>

        {/* Legend */}
        <div className="mt-2 pt-2 border-t border-[#272a2e] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#878c99]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[var(--accent)]" />
              <span>Bus de datos activo</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[#9c9af2]" />
              <span>Señal de control activa</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[#fa3abf]" />
              <span>CPSR y condición de salto</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[#272a2e]" />
              <span>Camino inactivo</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[#b5b8c0]">
            <Info className="w-3.5 h-3.5 text-[var(--accent)]" />
            Clic en cualquier bloque para inspeccionar sus puertos
          </span>
        </div>
      </div>

      {/* Bottom Inspector */}
      <div className="p-4 border-t border-[#272a2e] bg-[#1c1e21] grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6 p-3.5 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-mono text-[13px] font-semibold text-[var(--accent)]">
                {blockInfo.title}
              </h3>
              <p className="text-[11px] font-mono text-[#9c9af2]">{blockInfo.unit}</p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-[4px] font-mono text-[11px] border ${
                activeSet.has(selectedBlock)
                  ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                  : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
              }`}
            >
              {activeSet.has(selectedBlock) ? 'ACTIVO EN ESTE CICLO' : 'EN REPOSO'}
            </span>
          </div>
          <p className="text-[12px] text-[#878c99] leading-relaxed">{blockInfo.role}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[11px]">
            <div className="space-y-1">
              <span className="text-[#878c99] uppercase tracking-wider text-[10px]">Entradas</span>
              {blockInfo.inputs.map((inp) => (
                <div key={inp.name} className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] flex flex-col">
                  <span className="text-[#878c99] text-[10px]">{inp.name}</span>
                  <span className="text-[#e5e7eb] truncate">{inp.value}</span>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <span className="text-[#878c99] uppercase tracking-wider text-[10px]">Salidas</span>
              {blockInfo.outputs.map((out) => (
                <div key={out.name} className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#3b3e45] flex flex-col">
                  <span className="text-[#9c9af2] text-[10px]">{out.name}</span>
                  <span className="text-[var(--accent)] font-semibold truncate">{out.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 p-3.5 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#9c9af2]" />
              <h3 className="font-mono text-[13px] font-semibold text-[#e5e7eb]">
                Estado de Variables en este Ciclo
              </h3>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[11px]">
              {step.changedReg !== null && (
                <span className="px-2 py-0.5 rounded-[4px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]">
                  Escritura {formatArmReg(step.changedReg)}
                </span>
              )}
              {step.changedRamAddr !== null && (
                <span className="px-2 py-0.5 rounded-[4px] bg-[#e888f8]/15 border border-[#e888f8]/40 text-[#e888f8]">
                  Escritura RAM[{step.changedRamAddr}]
                </span>
              )}
            </div>
          </div>

          {variables.length === 0 ? (
            <p className="text-[12px] font-mono text-[#878c99]">
              No hay variables declaradas en este programa.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[12px]">
              {variables.map((v) => {
                const regVal = step.registersAfter[v.reg] | 0;
                const ramVal = (step.ramAfter[v.ramAddr] ?? 0) | 0;
                const regChanged = step.changedReg === v.reg;
                const ramChanged = step.changedRamAddr === v.ramAddr;
                const dispReg = v.varType === 'unsigned' ? String(regVal >>> 0) : String(regVal);
                const dispRam = v.varType === 'unsigned' ? String(ramVal >>> 0) : String(ramVal);
                return (
                  <div
                    key={v.name}
                    className={`p-2 rounded-[4px] border transition-colors ${
                      regChanged || ramChanged
                        ? 'bg-[#1c1e21] border-[var(--accent)]'
                        : 'bg-[#1c1e21] border-[#272a2e]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#e5e7eb] font-semibold">
                        {v.name}{' '}
                        <span className="text-[#878c99] font-normal">({v.varType})</span>
                      </span>
                      <span className="text-[#9c9af2]">
                        {v.regName} · RAM[{v.ramAddr}]
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span className={regChanged ? 'text-[var(--accent)] font-bold' : 'text-[#d7d9dd]'}>
                        Reg: {dispReg}
                      </span>
                      <span className={ramChanged ? 'text-[#e888f8] font-bold' : 'text-[#878c99]'}>
                        RAM: {dispRam}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
