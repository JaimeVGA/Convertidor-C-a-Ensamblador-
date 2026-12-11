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
  formatMipsReg,
  generateMipsTrace,
  MipsBlockId,
  MipsTraceStep,
} from '../compiler/mips/trace';
import { VariableSymbol } from '../compiler/semantic';
import type { AssembledLine, ExtraSimInit } from '../compiler/types';

interface MipsDatapathDiagramProps {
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
  if (val < 0 && val >= -32768) return `${val}`;
  return `0x${u.toString(16).padStart(8, '0')}`;
}

interface BlockDetails {
  title: string;
  unit: string;
  role: string;
  inputs: { name: string; value: string }[];
  outputs: { name: string; value: string }[];
}

function getBlockDetails(block: MipsBlockId, step: MipsTraceStep): BlockDetails {
  switch (block) {
    case 'PC':
      return {
        title: 'PC — Program Counter',
        unit: 'Registro de PC (32 bits)',
        role: 'Almacena la dirección actual en memoria de instrucciones y se actualiza con next_pc en cada ciclo.',
        inputs: [{ name: 'next_pc(31:0)', value: fmtHex32(step.nextPc) }],
        outputs: [{ name: 'PC(31:0)', value: fmtHex32(step.pc) }],
      };
    case 'PC4':
      return {
        title: 'Sumador PC + 4',
        unit: 'Adder (+4)',
        role: 'Calcula la dirección secuencial de la siguiente instrucción (PC + 4 bytes).',
        inputs: [{ name: 'PC(31:0)', value: fmtHex32(step.pc) }],
        outputs: [{ name: 'PC+4(31:0)', value: fmtHex32(step.pcPlus4) }],
      };
    case 'IMEM':
      return {
        title: 'IMEM — Memoria de Instrucciones',
        unit: 'instruction_memory (ROM)',
        role: 'Entrega la palabra de 32 bits correspondiente a la dirección del PC.',
        inputs: [{ name: 'addr(31:0)', value: `${fmtHex32(step.pc)} (ROM #${step.pc / 4})` }],
        outputs: [{ name: 'Instr(31:0)', value: `0x${step.hex} (${step.asmText})` }],
      };
    case 'CTRL':
      return {
        title: 'Unidad de Control MIPS32',
        unit: 'Control Unit (opcode + funct)',
        role: 'Decodifica opcode[31:26] y funct[5:0] para generar las señales de control del camino de datos.',
        inputs: [
          { name: 'opcode[31:26]', value: `0x${step.opcode.toString(16).padStart(2, '0')} (Tipo ${step.tipo})` },
          { name: 'funct[5:0]', value: `0x${step.funct.toString(16).padStart(2, '0')}` },
        ],
        outputs: [
          { name: 'ALUOp', value: step.control.aluControlLabel },
          { name: 'RegWrite / RegDst', value: `${step.control.regWrite} / ${step.control.regDst}` },
          { name: 'ALUSrc / ZeroExt', value: `${step.control.aluSrc} / ${step.control.zeroExt}` },
          { name: 'MemWrite / MemToReg', value: `${step.control.memWrite} / ${step.control.memToReg}` },
          { name: 'Branch / BranchNE', value: `${step.control.branch} / ${step.control.branchNE}` },
        ],
      };
    case 'REGDST':
      return {
        title: 'Mux RegDst (rt vs rd)',
        unit: 'mux2to1_5bit',
        role: 'Elige el registro destino: rt[20:16] en tipo I/LW o rd[15:11] en tipo R.',
        inputs: [
          { name: '0: rt[20:16]', value: `${formatMipsReg(step.rt)} ($${step.rt})` },
          { name: '1: rd[15:11]', value: `${formatMipsReg(step.rd)} ($${step.rd})` },
          { name: 'sel = RegDst', value: String(step.control.regDst) },
        ],
        outputs: [{ name: 'WriteReg (WA3)', value: `${formatMipsReg(step.writeReg)} ($${step.writeReg})` }],
      };
    case 'REGFILE':
      return {
        title: 'Banco de Registros ($zero..$ra)',
        unit: 'Register File (32 x 32-bit)',
        role: 'Lee rs (RD1) y rt (RD2); escribe WriteData en WriteReg si RegWrite = 1 ($zero siempre vale 0).',
        inputs: [
          { name: 'RA1 = rs[25:21]', value: `${formatMipsReg(step.rs)} ($${step.rs})` },
          { name: 'RA2 = rt[20:16]', value: `${formatMipsReg(step.rt)} ($${step.rt})` },
          { name: 'WA3 = WriteReg', value: `${formatMipsReg(step.writeReg)} ($${step.writeReg})` },
          { name: 'WD3 / RegWrite', value: `${step.writeBackData} / we=${step.control.regWrite}` },
        ],
        outputs: [
          { name: 'RD1(31:0)', value: `${step.rd1} (${fmtHex32(step.rd1)})` },
          { name: 'RD2(31:0)', value: `${step.rd2} (${fmtHex32(step.rd2)})` },
        ],
      };
    case 'EXT':
      return {
        title: 'Extensor de Inmediato (16 → 32 bits)',
        unit: 'Sign / Zero Extend',
        role: 'Extiende imm[15:0] con signo (ADDI/LW/SW/BEQ) o con ceros (ANDI/ORI/XORI según ZeroExt).',
        inputs: [
          { name: 'imm[15:0]', value: `0x${step.imm16.toString(16).padStart(4, '0')}` },
          { name: 'ZeroExt', value: String(step.control.zeroExt) },
        ],
        outputs: [{ name: 'ExtImm(31:0)', value: `${step.extImm} (${fmtHex32(step.extImm)})` }],
      };
    case 'SHL2':
      return {
        title: 'Desplazador << 2 (Offset de Salto)',
        unit: 'Shift Left 2',
        role: 'Convierte el desplazamiento en palabras (imm16) a desplazamiento en bytes (imm << 2).',
        inputs: [{ name: 'SignExtImm(31:0)', value: `${signExtend16Local(step.imm16)} pal.` }],
        outputs: [{ name: 'BranchOffset(31:0)', value: `${step.branchOffset} bytes` }],
      };
    case 'BR_ADD':
      return {
        title: 'Sumador de Salto (PC+4 + Offset)',
        unit: 'Branch Adder',
        role: 'Calcula la dirección destino del salto relativa a PC + 4.',
        inputs: [
          { name: 'PC+4', value: fmtHex32(step.pcPlus4) },
          { name: 'BranchOffset', value: `${step.branchOffset >= 0 ? '+' : ''}${step.branchOffset} bytes` },
        ],
        outputs: [{ name: 'PCBranch(31:0)', value: fmtHex32(step.pcBranch) }],
      };
    case 'ALUSRC':
      return {
        title: 'Mux ALUSrc (RD2 vs ExtImm)',
        unit: 'mux2to1_32bit',
        role: 'Selecciona entre el segundo registro leído RD2 (R/B) o el inmediato extendido ExtImm (I/L/S).',
        inputs: [
          { name: '0: RD2', value: `${step.rd2} (${fmtHex32(step.rd2)})` },
          { name: '1: ExtImm', value: `${step.extImm} (${fmtHex32(step.extImm)})` },
          { name: 'sel = ALUSrc', value: String(step.control.aluSrc) },
        ],
        outputs: [{ name: 'SrcB(31:0)', value: `${step.srcB} (${fmtHex32(step.srcB)})` }],
      };
    case 'ALU':
      return {
        title: 'ALU de 32 bits (MIPS32)',
        unit: 'Arithmetic Logic Unit',
        role: 'Ejecuta operaciones aritméticas, lógicas, corrimientos (shamt/variable), direcciones y comparación BEQ/BNE.',
        inputs: [
          { name: 'SrcA (RD1)', value: `${step.rd1} (${fmtHex32(step.rd1)})` },
          { name: 'SrcB / RD2', value: `${step.srcB} (${fmtHex32(step.srcB)})` },
          { name: 'Op / shamt', value: `${step.control.aluControlLabel}${step.useShamt ? ` (sh=${step.shamt})` : ''}` },
        ],
        outputs: [
          { name: 'ALUResult(31:0)', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` },
          { name: 'Zero Flag', value: step.zeroFlag ? '1 (Igual)' : '0 (Distinto)' },
        ],
      };
    case 'BR_LOGIC':
      return {
        title: 'Lógica de Salto (BEQ / BNE)',
        unit: 'Branch Decision Gate',
        role: 'Evalúa PCSrc = Branch AND (BranchNE ? !Zero : Zero) para decidir si se toma el salto.',
        inputs: [
          { name: 'Branch / BranchNE', value: `${step.control.branch} / ${step.control.branchNE}` },
          { name: 'Zero Flag', value: step.zeroFlag ? '1' : '0' },
        ],
        outputs: [{ name: 'PCSrc', value: step.takeBranch ? '1 (Salto tomado)' : '0 (PC + 4)' }],
      };
    case 'PCSRC':
      return {
        title: 'Mux PCSrc (PC+4 vs PCBranch)',
        unit: 'mux2to1_32bit',
        role: 'Selecciona el siguiente PC entre la ejecución secuencial (PC+4) o el destino del salto (PCBranch).',
        inputs: [
          { name: '0: PC+4', value: fmtHex32(step.pcPlus4) },
          { name: '1: PCBranch', value: fmtHex32(step.pcBranch) },
          { name: 'sel = PCSrc', value: step.takeBranch ? '1' : '0' },
        ],
        outputs: [{ name: 'next_pc(31:0)', value: fmtHex32(step.nextPc) }],
      };
    case 'DMEM':
      return {
        title: 'Memoria de Datos (RAM)',
        unit: 'Data Memory (32-bit)',
        role: 'Lee palabras (LW) o escribe RD2 en la dirección ALUResult cuando MemWrite = 1 (SW).',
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
        role: 'Elige si el dato escrito al Banco de Registros proviene de ALUResult o de ReadData (LW).',
        inputs: [
          { name: '0: ALUResult', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` },
          { name: '1: ReadData', value: `${step.readData} (${fmtHex32(step.readData)})` },
          { name: 'sel = MemToReg', value: String(step.control.memToReg) },
        ],
        outputs: [{ name: 'WriteBackData', value: `${step.writeBackData} (${fmtHex32(step.writeBackData)})` }],
      };
  }
}

function signExtend16Local(val: number): number {
  return (val << 16) >> 16;
}

export const MipsDatapathDiagram: React.FC<MipsDatapathDiagramProps> = ({
  listado,
  variables,
  numericInputs,
  extraInit,
  externalStepIdx,
  onStepIdxChange,
}) => {
  const trace = useMemo(
    () => generateMipsTrace(listado, variables, numericInputs, 5000, extraInit),
    [listado, variables, numericInputs, extraInit]
  );

  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(800);
  const [selectedBlock, setSelectedBlock] = useState<MipsBlockId>('ALU');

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
  const activeSet = new Set<MipsBlockId>(step.activeBlocks);

  const wireDataClass = (active: boolean) =>
    active ? 'stroke-[var(--accent)] datapath-wire-active' : 'stroke-[#272a2e]';

  const wireCtrlClass = (active: boolean) =>
    active ? 'stroke-[#9c9af2] datapath-wire-active' : 'stroke-[#272a2e]';

  const wireBranchCtrlClass = (active: boolean) =>
    active ? 'stroke-[#fa3abf] datapath-wire-active' : 'stroke-[#272a2e]';

  const blockBoxProps = (id: MipsBlockId) => {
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

  const tagFill = (id: MipsBlockId) =>
    selectedBlock === id ? 'var(--accent)' : activeSet.has(id) ? '#e5e7eb' : '#6b7280';

  const subFill = (id: MipsBlockId) =>
    activeSet.has(id) ? '#7dd3fc' : '#525866';

  return (
    <div className="bg-[#1c1e21] border border-[#272a2e] rounded-[4px] overflow-hidden">
      {/* Header & Controls */}
      <div className="px-4 py-3 border-b border-[#272a2e] bg-[#121317] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)]" />
            <Activity className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h2 className="text-[14px] font-mono font-medium text-[#e5e7eb]">
                Flujo de Datos Interactivo — Procesador MIPS32 (Monociclo)
              </h2>
              <p className="text-[12px] text-[#878c99]">
                Haz clic en cualquier bloque del esquema o reproduce paso a paso para inspeccionar registros ABI, buses y control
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

        {/* Playback Transport */}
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
              className="w-full accent-[#38bdf8] cursor-pointer"
            />
          </div>
        </div>

        {/* Control Signals Strip */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#272a2e] text-[11px] font-mono">
          <span className="text-[#878c99] mr-1">Control MIPS32:</span>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#9c9af2]/30 text-[#9c9af2]">
            ALU={step.control.aluControlLabel}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.regWrite ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            RegWrite={step.control.regWrite}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.regDst ? 'bg-[#9c9af2]/15 border-[#9c9af2]/40 text-[#9c9af2]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            RegDst={step.control.regDst}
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
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.zeroExt ? 'bg-[#9c9af2]/15 border-[#9c9af2]/40 text-[#9c9af2]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            ZeroExt={step.control.zeroExt}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.control.branch ? 'bg-[#fa3abf]/15 border-[#fa3abf]/40 text-[#fa3abf]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            Branch={step.control.branch}
          </span>
          <span className={`px-2 py-0.5 rounded-[4px] border ${step.zeroFlag && step.useBranchPath ? 'bg-[#fa3abf]/15 border-[#fa3abf]/40 text-[#fa3abf]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
            Zero={step.zeroFlag ? 1 : 0}
          </span>
          {step.useBranchPath && (
            <span className={`ml-auto px-2 py-0.5 rounded-[4px] border font-semibold inline-flex items-center gap-1 ${step.takeBranch ? 'bg-[#fa3abf]/15 border-[#fa3abf]/50 text-[#fa3abf]' : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'}`}>
              <GitBranch className="w-3 h-3" />
              {step.takeBranch ? 'Salto TOMADO' : 'Salto NO tomado (+4)'}
            </span>
          )}
        </div>
      </div>

      {/* Interactive SVG MIPS32 Datapath */}
      <div className="bg-[#121317] p-2 sm:p-4 overflow-x-auto">
        <svg
          viewBox="0 0 1160 630"
          className="w-full min-w-[820px] h-auto select-none font-mono"
          role="img"
          aria-label="Diagrama interactivo del procesador MIPS32"
        >
          <defs>
            <marker id="mips-arrow-accent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
            <marker id="mips-arrow-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#fa3abf" />
            </marker>
          </defs>

          <pattern id="mips-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#1c1e21" strokeWidth="1" />
          </pattern>
          <rect x="0" y="0" width="1160" height="630" fill="url(#mips-grid)" />

          {/* ================= DATA BUSES ================= */}
          <g fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            {/* PC -> IMEM & PC4 */}
            <path d="M 98 168 L 122 168 L 122 108 L 148 108" className={wireDataClass(true)} markerEnd="url(#mips-arrow-accent)" />
            <path d="M 122 168 L 122 296 L 148 296" className={wireDataClass(true)} markerEnd="url(#mips-arrow-accent)" />

            {/* PC4 -> PCSRC.d0 & BR_ADD */}
            <path d="M 228 296 L 246 296 L 246 534 L 742 534 L 742 486" className={wireDataClass(!step.takeBranch)} />
            <path d="M 246 296 L 246 434 L 610 434 L 610 456" className={wireDataClass(step.useBranchPath)} />

            {/* PCSRC -> PC (bottom loop) */}
            <path d="M 820 492 L 844 492 L 844 590 L 42 590 L 42 228" className={wireDataClass(true)} markerEnd="url(#mips-arrow-accent)" />

            {/* IMEM -> Spine x=298 */}
            <path d="M 264 108 L 298 108 L 298 394" className={wireDataClass(true)} />
            {/* Spine -> CTRL */}
            <path d="M 298 108 L 344 108" className={wireDataClass(true)} />
            {/* Spine -> REGFILE RA1 (rs) & RA2 (rt) */}
            <path d="M 298 202 L 454 202" className={wireDataClass(true)} />
            <path d="M 298 224 L 454 224" className={wireDataClass(step.useRs2ToAlu || step.useMemWrite || !step.control.regDst)} />
            {/* Spine -> REGDST d0 (rt), d1 (rd) */}
            <path d="M 298 242 L 344 242" className={wireDataClass(step.useWriteback && step.control.regDst === 0)} />
            <path d="M 298 262 L 344 262" className={wireDataClass(step.useWriteback && step.control.regDst === 1)} />
            {/* Spine -> EXT */}
            <path d="M 298 386 L 344 386" className={wireDataClass(step.useImmPath || step.useBranchPath)} />

            {/* REGDST -> REGFILE WA3 */}
            <path d="M 416 250 L 454 250" className={wireDataClass(step.useWriteback)} />

            {/* REGFILE RD1 -> ALU.A */}
            <path d="M 590 218 L 742 218" className={wireDataClass(true)} markerEnd="url(#mips-arrow-accent)" />
            {/* REGFILE RD2 -> ALUSRC.d0 & DMEM.WD */}
            <path d="M 590 278 L 638 278" className={wireDataClass(step.useRs2ToAlu)} />
            <path d="M 612 278 L 612 362 L 874 362 L 874 300 L 896 300" className={wireDataClass(step.useMemWrite)} />

            {/* EXT -> ALUSRC.d1 & SHL2 */}
            <path d="M 464 386 L 618 386 L 618 318 L 638 318" className={wireDataClass(step.useImmPath)} />
            <path d="M 464 386 L 478 386 L 478 486 L 490 486" className={wireDataClass(step.useBranchPath)} />

            {/* SHL2 -> BR_ADD -> PCSRC.d1 */}
            <path d="M 558 486 L 592 486" className={wireDataClass(step.useBranchPath)} />
            <path d="M 696 476 L 742 476" className={wireDataClass(step.takeBranch)} />

            {/* ALUSRC -> ALU.B */}
            <path d="M 708 296 L 742 296" className={wireDataClass(true)} markerEnd="url(#mips-arrow-accent)" />

            {/* ALU -> DMEM.Addr & MEMTOREG.d0 */}
            <path d="M 846 256 L 896 256" className={wireDataClass(step.useMemRead || step.useMemWrite)} />
            <path d="M 870 256 L 870 184 L 1030 184 L 1030 226 L 1048 226" className={wireDataClass(step.useWriteback && step.control.memToReg === 0)} />

            {/* DMEM -> MEMTOREG.d1 */}
            <path d="M 1012 268 L 1048 268" className={wireDataClass(step.useMemRead)} />

            {/* MEMTOREG -> Top Rail -> REGFILE WD3 */}
            <path d="M 1124 244 L 1142 244 L 1142 32 L 434 32 L 434 294 L 454 294" className={wireDataClass(step.useWriteback)} markerEnd={step.useWriteback ? 'url(#mips-arrow-accent)' : undefined} />
          </g>

          {/* ================= CONTROL & BRANCH WIRES ================= */}
          <g fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            {/* CTRL -> RegDst */}
            <path d="M 380 176 L 380 220" className={wireCtrlClass(step.useWriteback)} />
            {/* CTRL -> RegWrite */}
            <path d="M 488 94 L 522 94 L 522 184" className={wireCtrlClass(step.control.regWrite === 1)} />
            {/* CTRL -> ALUSrc */}
            <path d="M 488 112 L 672 112 L 672 268" className={wireCtrlClass(step.control.aluSrc === 1)} />
            {/* CTRL -> MemWrite */}
            <path d="M 488 130 L 954 130 L 954 226" className={wireCtrlClass(step.control.memWrite === 1)} />
            {/* CTRL -> MemToReg */}
            <path d="M 488 148 L 1086 148 L 1086 204" className={wireCtrlClass(step.control.memToReg === 1)} />
            {/* CTRL -> ZeroExt */}
            <path d="M 488 164 L 504 164 L 504 342 L 404 342 L 404 354" className={wireCtrlClass(step.control.zeroExt === 1)} />

            {/* CTRL -> BR_LOGIC & ALU.Zero -> BR_LOGIC -> PCSRC.sel */}
            <path d="M 488 78 L 790 78 L 790 190 L 790 200" className={wireCtrlClass(true)} />
            <path d="M 846 220 L 860 220 L 860 394 L 838 394" className={wireBranchCtrlClass(step.useBranchPath)} />
            <path d="M 488 164 L 728 164 L 728 394 L 742 394" className={wireBranchCtrlClass(step.useBranchPath)} />
            <path d="M 786 422 L 786 454" className={wireBranchCtrlClass(step.takeBranch)} markerEnd={step.takeBranch ? 'url(#mips-arrow-pink)' : undefined} />
          </g>

          {/* ================= BLOCKS ================= */}
          {/* PC */}
          <g onClick={() => setSelectedBlock('PC')} className="cursor-pointer">
            <rect x="24" y="132" width="74" height="96" rx="4" {...blockBoxProps('PC')} />
            <text x="61" y="152" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('PC')}>PC</text>
            <text x="61" y="168" textAnchor="middle" fontSize="9" fill={subFill('PC')}>Program Cnt</text>
            <text x="61" y="196" textAnchor="middle" fontSize="10" fill="var(--accent)">{step.pcHex}</text>
          </g>

          {/* IMEM */}
          <g onClick={() => setSelectedBlock('IMEM')} className="cursor-pointer">
            <rect x="148" y="72" width="116" height="72" rx="4" {...blockBoxProps('IMEM')} />
            <text x="206" y="92" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('IMEM')}>IMEM</text>
            <text x="206" y="106" textAnchor="middle" fontSize="9" fill={subFill('IMEM')}>Inst. Memory</text>
            <text x="206" y="128" textAnchor="middle" fontSize="10" fill="var(--accent)">0x{step.hex}</text>
          </g>

          {/* PC4 */}
          <g onClick={() => setSelectedBlock('PC4')} className="cursor-pointer">
            <rect x="148" y="268" width="80" height="56" rx="4" {...blockBoxProps('PC4')} />
            <text x="188" y="288" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('PC4')}>PC + 4</text>
            <text x="188" y="308" textAnchor="middle" fontSize="10" fill="var(--accent)">{fmtShortHex(step.pcPlus4)}</text>
          </g>

          {/* CTRL */}
          <g onClick={() => setSelectedBlock('CTRL')} className="cursor-pointer">
            <rect x="344" y="60" width="144" height="116" rx="4" {...blockBoxProps('CTRL')} />
            <text x="416" y="80" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('CTRL')}>Control Unit</text>
            <text x="416" y="96" textAnchor="middle" fontSize="9" fill={subFill('CTRL')}>op + funct decoder</text>
            <text x="416" y="120" textAnchor="middle" fontSize="10" fill="#9c9af2">{step.mnemonic} (Tipo {step.tipo})</text>
            <text x="416" y="140" textAnchor="middle" fontSize="9" fill="#d7d9dd">ALU: {step.control.aluControlLabel}</text>
            <text x="416" y="158" textAnchor="middle" fontSize="8.5" fill="#878c99">
              rw={step.control.regWrite} rd={step.control.regDst} as={step.control.aluSrc}
            </text>
          </g>

          {/* REGDST */}
          <g onClick={() => setSelectedBlock('REGDST')} className="cursor-pointer">
            <rect x="344" y="220" width="72" height="58" rx="4" {...blockBoxProps('REGDST')} />
            <text x="380" y="238" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('REGDST')}>RegDst</text>
            <text x="380" y="253" textAnchor="middle" fontSize="9" fill="#d9f07c">{formatMipsReg(step.writeReg)}</text>
            <text x="380" y="268" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.regDst}</text>
          </g>

          {/* REGFILE */}
          <g onClick={() => setSelectedBlock('REGFILE')} className="cursor-pointer">
            <rect x="454" y="184" width="136" height="136" rx="4" {...blockBoxProps('REGFILE')} />
            <text x="522" y="204" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('REGFILE')}>Register File</text>
            <text x="522" y="219" textAnchor="middle" fontSize="9" fill={subFill('REGFILE')}>$zero..$ra (32b)</text>
            <text x="462" y="206" fontSize="8.5" fill="#878c99">rs:{formatMipsReg(step.rs)}</text>
            <text x="462" y="228" fontSize="8.5" fill="#878c99">rt:{formatMipsReg(step.rt)}</text>
            <text x="462" y="254" fontSize="8.5" fill="#878c99">wa:{formatMipsReg(step.writeReg)}</text>
            <text x="462" y="298" fontSize="8.5" fill="#878c99">wd3 (we={step.control.regWrite})</text>
            <text x="582" y="222" textAnchor="end" fontSize="9" fill="#d9f07c">RD1:{step.rd1}</text>
            <text x="582" y="282" textAnchor="end" fontSize="9" fill="#d9f07c">RD2:{step.rd2}</text>
          </g>

          {/* EXT */}
          <g onClick={() => setSelectedBlock('EXT')} className="cursor-pointer">
            <rect x="344" y="354" width="120" height="64" rx="4" {...blockBoxProps('EXT')} />
            <text x="404" y="372" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('EXT')}>Sign / Zero Ext</text>
            <text x="404" y="388" textAnchor="middle" fontSize="9" fill={subFill('EXT')}>16 → 32 bits</text>
            <text x="404" y="406" textAnchor="middle" fontSize="9.5" fill={step.useImmPath || step.useBranchPath ? 'var(--accent)' : '#6b7280'}>
              {step.useImmPath || step.useBranchPath ? step.extImm : '—'}
            </text>
          </g>

          {/* SHL2 */}
          <g onClick={() => setSelectedBlock('SHL2')} className="cursor-pointer">
            <rect x="490" y="458" width="68" height="54" rx="4" {...blockBoxProps('SHL2')} />
            <text x="524" y="478" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('SHL2')}>&lt;&lt; 2</text>
            <text x="524" y="498" textAnchor="middle" fontSize="9" fill={step.useBranchPath ? 'var(--accent)' : '#6b7280'}>
              {step.useBranchPath ? `${step.branchOffset}B` : '—'}
            </text>
          </g>

          {/* BR_ADD */}
          <g onClick={() => setSelectedBlock('BR_ADD')} className="cursor-pointer">
            <rect x="592" y="456" width="104" height="58" rx="4" {...blockBoxProps('BR_ADD')} />
            <text x="644" y="476" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('BR_ADD')}>Branch Add</text>
            <text x="644" y="498" textAnchor="middle" fontSize="9.5" fill={step.useBranchPath ? 'var(--accent)' : '#6b7280'}>
              {step.useBranchPath ? fmtShortHex(step.pcBranch) : '—'}
            </text>
          </g>

          {/* ALUSRC */}
          <g onClick={() => setSelectedBlock('ALUSRC')} className="cursor-pointer">
            <rect x="638" y="268" width="70" height="70" rx="4" {...blockBoxProps('ALUSRC')} />
            <text x="673" y="286" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('ALUSRC')}>ALUSrc</text>
            <text x="673" y="305" textAnchor="middle" fontSize="9.5" fill="var(--accent)">{fmtShortHex(step.srcB)}</text>
            <text x="673" y="324" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.aluSrc}</text>
          </g>

          {/* ALU */}
          <g onClick={() => setSelectedBlock('ALU')} className="cursor-pointer">
            <rect x="742" y="200" width="104" height="114" rx="4" {...blockBoxProps('ALU')} />
            <text x="794" y="220" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('ALU')}>ALU 32-bit</text>
            <text x="794" y="238" textAnchor="middle" fontSize="9.5" fill="#9c9af2">{step.control.aluControlLabel}</text>
            <text x="794" y="264" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--accent)">
              {fmtShortHex(step.aluResult)}
            </text>
            <text x="794" y="286" textAnchor="middle" fontSize="8.5" fill={step.zeroFlag ? '#fa3abf' : '#878c99'}>
              Zero = {step.zeroFlag ? 1 : 0}
            </text>
          </g>

          {/* BR_LOGIC */}
          <g onClick={() => setSelectedBlock('BR_LOGIC')} className="cursor-pointer">
            <rect x="742" y="366" width="96" height="56" rx="4" {...blockBoxProps('BR_LOGIC')} />
            <text x="790" y="384" textAnchor="middle" fontSize="10" fontWeight="700" fill={tagFill('BR_LOGIC')}>Branch Gate</text>
            <text x="790" y="400" textAnchor="middle" fontSize="8.5" fill="#878c99">
              {step.control.branchNE ? 'Branch & !Z' : 'Branch & Z'}
            </text>
            <text x="790" y="414" textAnchor="middle" fontSize="9" fill={step.takeBranch ? '#fa3abf' : '#6b7280'}>
              PCSrc={step.takeBranch ? 1 : 0}
            </text>
          </g>

          {/* PCSRC */}
          <g onClick={() => setSelectedBlock('PCSRC')} className="cursor-pointer">
            <rect x="742" y="454" width="78" height="70" rx="4" {...blockBoxProps('PCSRC')} />
            <text x="781" y="472" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('PCSRC')}>PCSrc</text>
            <text x="781" y="492" textAnchor="middle" fontSize="9.5" fill="var(--accent)">{fmtShortHex(step.nextPc)}</text>
            <text x="781" y="510" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.takeBranch ? 1 : 0}</text>
          </g>

          {/* DMEM */}
          <g onClick={() => setSelectedBlock('DMEM')} className="cursor-pointer">
            <rect x="896" y="226" width="116" height="104" rx="4" {...blockBoxProps('DMEM')} />
            <text x="954" y="246" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('DMEM')}>Data Memory</text>
            <text x="954" y="262" textAnchor="middle" fontSize="9" fill={subFill('DMEM')}>RAM (LW / SW)</text>
            <text x="954" y="286" textAnchor="middle" fontSize="9.5" fill={step.useMemRead || step.useMemWrite ? 'var(--accent)' : '#6b7280'}>
              {step.useMemRead
                ? `LW → ${step.readData}`
                : step.useMemWrite
                ? `SW [${step.aluResult}]=${step.rd2}`
                : 'Inactiva'}
            </text>
            <text x="954" y="312" textAnchor="middle" fontSize="8.5" fill="#878c99">
              MemWrite={step.control.memWrite}
            </text>
          </g>

          {/* MEMTOREG */}
          <g onClick={() => setSelectedBlock('MEMTOREG')} className="cursor-pointer">
            <rect x="1048" y="204" width="76" height="82" rx="4" {...blockBoxProps('MEMTOREG')} />
            <text x="1086" y="224" textAnchor="middle" fontSize="10.5" fontWeight="700" fill={tagFill('MEMTOREG')}>MemToReg</text>
            <text x="1086" y="248" textAnchor="middle" fontSize="9.5" fill={step.useWriteback ? 'var(--accent)' : '#6b7280'}>
              {step.useWriteback ? fmtShortHex(step.writeBackData) : '—'}
            </text>
            <text x="1086" y="270" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.memToReg}</text>
          </g>

          {/* Floating Wire Labels */}
          <text x="690" y="24" fontSize="9.5" fill={step.useWriteback ? 'var(--accent)' : '#6b7280'}>
            WriteBackData(31:0) = {fmtShortHex(step.writeBackData)}
          </text>
          <text x="410" y="582" fontSize="9.5" fill="var(--accent)">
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
              <span>Decisión de salto (BEQ/BNE)</span>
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
                  Escritura {formatMipsReg(step.changedReg)}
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
