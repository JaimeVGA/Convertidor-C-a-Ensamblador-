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
  generateRiscvTrace,
  RiscvBlockId,
  RiscvTraceStep,
} from '../compiler/riscv/trace';
import { VariableSymbol } from '../compiler/semantic';
import type { AssembledLine, ExtraSimInit } from '../compiler/types';

interface RiscvDatapathDiagramProps {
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
  if (val < 0 && val >= -2048) return `${val}`;
  return `0x${u.toString(16).padStart(8, '0')}`;
}

interface BlockDetails {
  title: string;
  entity: string;
  role: string;
  inputs: { name: string; value: string }[];
  outputs: { name: string; value: string }[];
}

function getBlockDetails(
  block: RiscvBlockId,
  step: RiscvTraceStep
): BlockDetails {
  switch (block) {
    case 'U16':
      return {
        title: 'U16 — Registro PC',
        entity: 'pc_register',
        role: 'Mantiene la dirección actual del Contador de Programa (PC) y actualiza a next_pc en cada flanco de reloj.',
        inputs: [
          { name: 'next_pc(31:0)', value: fmtHex32(step.nextPc) },
          { name: 'reset_pc', value: '0' },
        ],
        outputs: [{ name: 'pc_out(31:0)', value: fmtHex32(step.pc) }],
      };
    case 'U9':
      return {
        title: 'U9 — Memoria de Instrucciones',
        entity: 'instruction_memory_2',
        role: 'ROM combinacional que entrega la palabra de instrucción de 32 bits correspondiente a pc_out.',
        inputs: [{ name: 'addr(31:0)', value: `${fmtHex32(step.pc)} (ROM #${step.pc / 4})` }],
        outputs: [{ name: 'data(31:0) / INSTRU', value: `0x${step.hex} (${step.asmText})` }],
      };
    case 'U1':
      return {
        title: 'U1 — Banco de Registros',
        entity: 'BancoDeRegistros',
        role: 'Lee los dos operandos fuente (rs1, rs2) y escribe Resultado_Final en rd cuando reg_write = 1.',
        inputs: [
          { name: 'a1 = INSTRU(19:15)', value: `x${step.rs1}` },
          { name: 'a2 = INSTRU(24:20)', value: `x${step.rs2}` },
          { name: 'ad = INSTRU(11:7)', value: `x${step.rd}` },
          { name: 'di (Resultado_Final)', value: `${step.resultadoFinal} (${fmtHex32(step.resultadoFinal)})` },
          { name: 'we (reg_write)', value: String(step.control.regWrite) },
        ],
        outputs: [
          { name: 'do1(31:0)', value: `${step.do1} (${fmtHex32(step.do1)})` },
          { name: 'do2(31:0)', value: `${step.do2} (${fmtHex32(step.do2)})` },
        ],
      };
    case 'U2':
      return {
        title: 'U2 — Decodificador de Control',
        entity: 'control_decoder_mejorado',
        role: 'Decodifica opcode, funct3 y funct7 para generar todas las señales de control del datapath.',
        inputs: [
          { name: 'opcode(6:0)', value: `0x${step.opcode.toString(16).padStart(2, '0')} (Tipo ${step.tipo})` },
          { name: 'funct3(2:0)', value: step.funct3.toString(2).padStart(3, '0') },
          { name: 'funct7(6:0)', value: step.funct7.toString(2).padStart(7, '0') },
        ],
        outputs: [
          { name: 'alu_control(3:0)', value: `${step.control.aluControlCode} (${step.control.aluControlLabel})` },
          { name: 'alu_src / imm_src', value: `${step.control.aluSrc} / ${step.control.immSrc}` },
          { name: 'reg_write / mem_write', value: `${step.control.regWrite} / ${step.control.memWrite}` },
          { name: 'result_src / branch / br_neg', value: `${step.control.resultSrc} / ${step.control.branch} / ${step.control.brNeg}` },
        ],
      };
    case 'U8':
      return {
        title: 'U8 — Mux de Campo Inmediato (5 bits)',
        entity: 'mux2to1_5bit',
        role: 'Selecciona entre INSTRU(24:20) (tipo I/L) o INSTRU(11:7) (tipo S) para formar los bits bajos del inmediato.',
        inputs: [
          { name: 'd0 = INSTRU(24:20)', value: `${step.rs2} (${step.rs2.toString(2).padStart(5, '0')})` },
          { name: 'd1 = INSTRU(11:7)', value: `${step.rd} (${step.rd.toString(2).padStart(5, '0')})` },
          { name: 'sel (Imm_SRC)', value: String(step.control.immSrc) },
        ],
        outputs: [{ name: 'y(4:0)', value: `${step.u8Out} (${step.u8Out.toString(2).padStart(5, '0')})` }],
      };
    case 'U17':
      return {
        title: 'U17 — Concatenador de Inmediato',
        entity: 'conca',
        role: 'Une INSTRU(31:25) con la salida de 5 bits de U8 para producir imm12(11:0).',
        inputs: [
          { name: 'imm_izq = INSTRU(31:25)', value: step.funct7.toString(2).padStart(7, '0') },
          { name: 'imm_De = U8.y(4:0)', value: step.u8Out.toString(2).padStart(5, '0') },
        ],
        outputs: [{ name: 'imm12(11:0)', value: `0x${step.u17Imm12.toString(16).padStart(3, '0')}` }],
      };
    case 'U4':
      return {
        title: 'U4 — Extensión de Signo (12 → 32 bits)',
        entity: 'sign_extension',
        role: 'Extiende con signo el inmediato de 12 bits a una palabra de 32 bits (Inmediato).',
        inputs: [{ name: 'imm12(11:0)', value: `0x${step.u17Imm12.toString(16).padStart(3, '0')}` }],
        outputs: [{ name: 'imm_ext(31:0)', value: `${step.immExt} (${fmtHex32(step.immExt)})` }],
      };
    case 'U3':
      return {
        title: 'U3 — Mux Operando B de la ALU',
        entity: 'mux2to1_32bit',
        role: 'Elige entre do2 (registro rs2 en tipo R/B) o Inmediato (tipo I/L/S) como entrada B de la ALU.',
        inputs: [
          { name: 'd0 = do2(31:0)', value: `${step.do2} (${fmtHex32(step.do2)})` },
          { name: 'd1 = Inmediato(31:0)', value: `${step.immExt} (${fmtHex32(step.immExt)})` },
          { name: 'sel (alu_src)', value: String(step.control.aluSrc) },
        ],
        outputs: [{ name: 'y(31:0) → ALU.B', value: `${step.aluB} (${fmtHex32(step.aluB)})` }],
      };
    case 'U5':
      return {
        title: 'U5 — ALU de 32 bits',
        entity: 'alu_32bit',
        role: 'Ejecuta operaciones aritméticas, lógicas, corrimientos, cálculo de dirección (LW/SW) y comparaciones (tipo B).',
        inputs: [
          { name: 'A = do1(31:0)', value: `${step.do1} (${fmtHex32(step.do1)})` },
          { name: 'B = U3.y(31:0)', value: `${step.aluB} (${fmtHex32(step.aluB)})` },
          { name: 'alu_control(3:0)', value: `${step.control.aluControlCode} (${step.control.aluControlLabel})` },
        ],
        outputs: [
          { name: 'ALU_Result(31:0)', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` },
          { name: 'ALU_Result(0)', value: String(step.aluBit0) },
        ],
      };
    case 'U6':
      return {
        title: 'U6 — Memoria de Datos (RAM)',
        entity: 'data_memory',
        role: 'Lee palabras de 32 bits (LW) o escribe write_data en address cuando mem_write = 1 (SW).',
        inputs: [
          { name: 'address = ALU_Result', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` },
          { name: 'write_data = do2', value: `${step.do2} (${fmtHex32(step.do2)})` },
          { name: 'mem_write', value: String(step.control.memWrite) },
        ],
        outputs: [{ name: 'read_data(31:0)', value: `${step.readData} (${fmtHex32(step.readData)})` }],
      };
    case 'U7':
      return {
        title: 'U7 — Mux Write-Back (Resultado Final)',
        entity: 'mux2to1_32bit',
        role: 'Selecciona si el valor que regresa al Banco de Registros proviene de ALU_Result o de Read_data (RAM).',
        inputs: [
          { name: 'd0 = ALU_Result', value: `${step.aluResult} (${fmtHex32(step.aluResult)})` },
          { name: 'd1 = Read_data', value: `${step.readData} (${fmtHex32(step.readData)})` },
          { name: 'sel (resultado_src)', value: String(step.control.resultSrc) },
        ],
        outputs: [{ name: 'y = Resultado_Final', value: `${step.resultadoFinal} (${fmtHex32(step.resultadoFinal)})` }],
      };
    case 'U13':
      return {
        title: 'U13 — Generador de Offset de Salto',
        entity: 'branch_imm_gen',
        role: 'Reconstruye y extiende con signo el desplazamiento de 13 bits (tipo B) desde INSTRU(31:25) e INSTRU(11:7).',
        inputs: [
          { name: 'instru_31_25', value: step.funct7.toString(2).padStart(7, '0') },
          { name: 'instru_11_7', value: step.rd.toString(2).padStart(5, '0') },
        ],
        outputs: [{ name: 'imm_b_ext(31:0)', value: `${step.immBExt} bytes (${step.immBExt / 4} instr.)` }],
      };
    case 'U11':
      return {
        title: 'U11 — Selector de Polaridad de Salto',
        entity: 'mux2to1_1bit',
        role: 'Selecciona ALU_Result(0) directo (BEQ/BLT/BLTU) o invertido (~ALU_Result(0) para BNE/BGE/BGEU).',
        inputs: [
          { name: 'd0 = ALU_Result(0)', value: String(step.aluBit0) },
          { name: 'd1 = ~ALU_Result(0)', value: String(step.aluBit0 ^ 1) },
          { name: 'sel (br_neg)', value: String(step.control.brNeg) },
        ],
        outputs: [{ name: 'y → AND', value: String(step.u11Out) }],
      };
    case 'AND':
      return {
        title: 'Compuerta AND de Salto',
        entity: 'AND2',
        role: 'Habilita el salto condicional solo cuando branch = 1 y se cumple la condición evaluada en U11.',
        inputs: [
          { name: 'branch (U2)', value: String(step.control.branch) },
          { name: 'cond_ok (U11.y)', value: String(step.u11Out) },
        ],
        outputs: [{ name: 'takeBranch → U14.sel', value: step.takeBranch ? '1 (Salta)' : '0 (No salta)' }],
      };
    case 'U18':
      return {
        title: 'U18 — Generador de Constante 4',
        entity: 'const_4_gen',
        role: 'Suministra el incremento fijo de +4 bytes (siguiente instrucción secuencial) hacia U14.',
        inputs: [],
        outputs: [{ name: 'const_4(31:0)', value: '+4 (0x00000004)' }],
      };
    case 'U14':
      return {
        title: 'U14 — Mux de Incremento de PC',
        entity: 'mux2to1_32bit',
        role: 'Elige entre +4 bytes (flujo normal) o imm_b_ext (salto tipo B tomado).',
        inputs: [
          { name: 'd0 = const_4', value: '+4' },
          { name: 'd1 = imm_b_ext', value: `${step.immBExt}` },
          { name: 'sel (AND)', value: step.takeBranch ? '1' : '0' },
        ],
        outputs: [{ name: 'y → U15.increment', value: `${step.pcIncrement >= 0 ? '+' : ''}${step.pcIncrement} bytes` }],
      };
    case 'U15':
      return {
        title: 'U15 — Sumador de PC',
        entity: 'pc_adder',
        role: 'Calcula next_pc = pc_out + increment para el siguiente ciclo de reloj.',
        inputs: [
          { name: 'pc_in = pc_out', value: fmtHex32(step.pc) },
          { name: 'increment = U14.y', value: `${step.pcIncrement >= 0 ? '+' : ''}${step.pcIncrement}` },
        ],
        outputs: [{ name: 'next_pc(31:0)', value: fmtHex32(step.nextPc) }],
      };
  }
}

export const RiscvDatapathDiagram: React.FC<RiscvDatapathDiagramProps> = ({
  listado,
  variables,
  numericInputs,
  extraInit,
  externalStepIdx,
  onStepIdxChange,
}) => {
  const trace = useMemo(
    () => generateRiscvTrace(listado, variables, numericInputs, 5000, extraInit),
    [listado, variables, numericInputs, extraInit]
  );

  const [stepIdx, setStepIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(800);
  const [selectedBlock, setSelectedBlock] = useState<RiscvBlockId>('U5');

  const setSyncedStep = (next: number) => {
    const clamped = Math.max(0, Math.min(next, Math.max(0, trace.steps.length - 1)));
    setStepIdx(clamped);
    onStepIdxChange?.(clamped);
  };

  // Reset playback cleanly whenever compiled program or inputs change
  useEffect(() => {
    setStepIdx(0);
    setIsPlaying(false);
  }, [trace]);

  // Sync external step cursor from SimulatorPanel
  useEffect(() => {
    if (externalStepIdx !== undefined) {
      setIsPlaying(false);
      setStepIdx(Math.max(0, Math.min(externalStepIdx, Math.max(0, trace.steps.length - 1))));
    }
  }, [externalStepIdx, trace.steps.length]);

  // Playback timer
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

  if (trace.steps.length === 0) {
    return null;
  }

  const safeIdx = Math.min(stepIdx, trace.steps.length - 1);
  const step = trace.steps[safeIdx];
  const blockInfo = getBlockDetails(selectedBlock, step);
  const activeSet = new Set<RiscvBlockId>(step.activeBlocks);

  const wireDataClass = (active: boolean) =>
    active
      ? 'stroke-[var(--accent)] datapath-wire-active'
      : 'stroke-[#272a2e]';

  const wireCtrlClass = (active: boolean) =>
    active
      ? 'stroke-[#9c9af2] datapath-wire-active'
      : 'stroke-[#272a2e]';

  const wireBranchCtrlClass = (active: boolean) =>
    active
      ? 'stroke-[#fa3abf] datapath-wire-active'
      : 'stroke-[#272a2e]';

  const blockBoxProps = (id: RiscvBlockId) => {
    const isActive = activeSet.has(id);
    const isSelected = selectedBlock === id;
    return {
      onClick: () => setSelectedBlock(id),
      className: 'cursor-pointer transition-all',
      fill: isSelected ? '#23272e' : '#1c1e21',
      stroke: isSelected
        ? '#a8ff53'
        : isActive
        ? '#4e545e'
        : '#272a2e',
      strokeWidth: isSelected ? 2 : 1.2,
    };
  };

  const tagFill = (id: RiscvBlockId) =>
    selectedBlock === id
      ? '#a8ff53'
      : activeSet.has(id)
      ? '#e5e7eb'
      : '#6b7280';

  const subFill = (id: RiscvBlockId) =>
    activeSet.has(id) ? '#afec73' : '#525866';

  return (
    <div className="bg-[#1c1e21] border border-[#272a2e] rounded-[4px] overflow-hidden">
      {/* Section Header & Playback Controls */}
      <div className="px-4 py-3 border-b border-[#272a2e] bg-[#121317] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-[var(--accent)] shadow-[0_0_8px_var(--accent-glow)]" />
            <Activity className="w-4 h-4 text-[var(--accent)]" />
            <div>
              <h2 className="text-[14px] font-mono font-medium text-[#e5e7eb]">
                Flujo de Datos Interactivo — Procesador RISC-V (Active-HDL U1..U18)
              </h2>
              <p className="text-[12px] text-[#878c99]">
                Haz clic en cualquier bloque del esquema o reproduce paso a paso para inspeccionar los buses y señales de control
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

        {/* Playback Transport + Scrubber */}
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

            {/* Speed selector */}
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

          {/* Cycle range scrubber */}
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
              className="w-full accent-[#a8ff53] cursor-pointer"
            />
          </div>
        </div>

        {/* U2 Control Signals Live Strip */}
        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#272a2e] text-[11px] font-mono">
          <span className="text-[#878c99] mr-1">U2 Control:</span>
          <span className="px-2 py-0.5 rounded-[4px] bg-[#1c1e21] border border-[#9c9af2]/30 text-[#9c9af2]">
            alu_ctrl={step.control.aluControlCode} ({step.control.aluControlLabel})
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] border ${
              step.control.aluSrc
                ? 'bg-[#9c9af2]/15 border-[#9c9af2]/40 text-[#9c9af2]'
                : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
            }`}
          >
            alu_src={step.control.aluSrc}
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] border ${
              step.control.regWrite
                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
            }`}
          >
            reg_write={step.control.regWrite}
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] border ${
              step.control.memWrite
                ? 'bg-[#e888f8]/15 border-[#e888f8]/40 text-[#e888f8]'
                : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
            }`}
          >
            mem_write={step.control.memWrite}
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] border ${
              step.control.resultSrc
                ? 'bg-[#d9f07c]/15 border-[#d9f07c]/40 text-[#d9f07c]'
                : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
            }`}
          >
            result_src={step.control.resultSrc}
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] border ${
              step.control.immSrc
                ? 'bg-[#9c9af2]/15 border-[#9c9af2]/40 text-[#9c9af2]'
                : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
            }`}
          >
            imm_src={step.control.immSrc}
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] border ${
              step.control.branch
                ? 'bg-[#fa3abf]/15 border-[#fa3abf]/40 text-[#fa3abf]'
                : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
            }`}
          >
            branch={step.control.branch}
          </span>
          <span
            className={`px-2 py-0.5 rounded-[4px] border ${
              step.control.brNeg
                ? 'bg-[#fa3abf]/15 border-[#fa3abf]/40 text-[#fa3abf]'
                : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
            }`}
          >
            br_neg={step.control.brNeg}
          </span>
          {step.useBranchPath && (
            <span
              className={`ml-auto px-2 py-0.5 rounded-[4px] border font-semibold inline-flex items-center gap-1 ${
                step.takeBranch
                  ? 'bg-[#fa3abf]/15 border-[#fa3abf]/50 text-[#fa3abf]'
                  : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
              }`}
            >
              <GitBranch className="w-3 h-3" />
              {step.takeBranch ? 'Salto TOMADO' : 'Salto NO tomado (+4)'}
            </span>
          )}
        </div>
      </div>

      {/* Interactive SVG Datapath Canvas */}
      <div className="bg-[#121317] p-2 sm:p-4 overflow-x-auto">
        <svg
          viewBox="0 0 1160 650"
          className="w-full min-w-[820px] h-auto select-none font-mono"
          role="img"
          aria-label="Diagrama interactivo del procesador RISC-V U1 a U18"
        >
          <defs>
            <marker
              id="arrow-lime"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#a8ff53" />
            </marker>
            <marker
              id="arrow-violet"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#9c9af2" />
            </marker>
            <marker
              id="arrow-pink"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#fa3abf" />
            </marker>
          </defs>

          {/* Subtle Schematic Grid */}
          <pattern id="datapath-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#1c1e21" strokeWidth="1" />
          </pattern>
          <rect x="0" y="0" width="1160" height="650" fill="url(#datapath-grid)" />

          {/* ================= DATA BUSES (32-bit / 5-bit) ================= */}
          <g fill="none" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            {/* pc_out -> U9.addr & U15.pc_in */}
            <path d="M 96 168 L 122 168 L 122 104 L 146 104" className={wireDataClass(true)} markerEnd="url(#arrow-lime)" />
            <path d="M 122 168 L 154 168 L 154 282" className={wireDataClass(true)} markerEnd="url(#arrow-lime)" />

            {/* U15.next_pc -> U16.next_pc */}
            <path d="M 102 330 L 42 330 L 42 238" className={wireDataClass(true)} markerEnd="url(#arrow-lime)" />

            {/* U18.const_4 -> U14.d0 */}
            <path d="M 126 550 L 126 498" className={wireDataClass(!step.takeBranch)} markerEnd={!step.takeBranch ? 'url(#arrow-lime)' : undefined} />

            {/* U13.imm_b_ext -> U14.d1 */}
            <path d="M 214 476 L 178 476" className={wireDataClass(step.takeBranch)} markerEnd={step.takeBranch ? 'url(#arrow-lime)' : undefined} />

            {/* U14.y -> U15.increment */}
            <path d="M 142 414 L 142 380" className={wireDataClass(true)} markerEnd="url(#arrow-lime)" />

            {/* U9.data -> INSTRU(31:0) vertical spine at x=316 */}
            <path d="M 272 104 L 316 104 L 316 496" className={wireDataClass(true)} />
            {/* Spine to U1 (a1, a2, ad) */}
            <path d="M 316 112 L 366 112" className={wireDataClass(true)} />
            <path d="M 316 138 L 366 138" className={wireDataClass(step.useRs2ToAlu || step.useMemWrite)} />
            <path d="M 316 164 L 366 164" className={wireDataClass(step.useWriteback || step.useImmPath)} />
            {/* Spine to U8 (d0, d1) */}
            <path d="M 316 286 L 392 286" className={wireDataClass(step.useImmPath && step.control.immSrc === 0)} />
            <path d="M 316 306 L 392 306" className={wireDataClass(step.useImmPath && step.control.immSrc === 1)} />
            {/* Spine to U17.imm_izq (31:25) */}
            <path d="M 316 250 L 474 250 L 474 282 L 490 282" className={wireDataClass(step.useImmPath)} />
            {/* Spine to U2 (funct3, funct7, opcode) */}
            <path d="M 316 404 L 392 404" className={wireDataClass(true)} />
            <path d="M 316 426 L 392 426" className={wireDataClass(true)} />
            <path d="M 316 448 L 392 448" className={wireDataClass(true)} />
            {/* Spine left to U13 (branch_imm_gen) */}
            <path d="M 316 468 L 304 468" className={wireDataClass(step.useBranchPath)} />
            <path d="M 316 490 L 304 490" className={wireDataClass(step.useBranchPath)} />

            {/* U8 -> U17 -> U4 -> U3.d1 */}
            <path d="M 466 298 L 490 298" className={wireDataClass(step.useImmPath)} />
            <path d="M 556 296 L 580 296" className={wireDataClass(step.useImmPath)} />
            <path d="M 672 296 L 700 296" className={wireDataClass(step.useImmPath)} markerEnd={step.useImmPath ? 'url(#arrow-lime)' : undefined} />

            {/* U1.do1 -> U5.A */}
            <path d="M 504 128 L 788 128 L 788 182 L 806 182" className={wireDataClass(true)} markerEnd="url(#arrow-lime)" />

            {/* U1.do2 -> U3.d0 */}
            <path d="M 504 184 L 564 184 L 564 258 L 700 258" className={wireDataClass(step.useRs2ToAlu)} />
            {/* U1.do2 -> U6.write_data (SW) */}
            <path d="M 564 184 L 564 344 L 936 344 L 936 270 L 964 270" className={wireDataClass(step.useMemWrite)} />

            {/* U3.y -> U5.B */}
            <path d="M 772 276 L 788 276 L 788 218 L 806 218" className={wireDataClass(true)} markerEnd="url(#arrow-lime)" />

            {/* U5.ALU_Result -> U6.address & U7.d0 */}
            <path d="M 908 198 L 936 198 L 936 216 L 964 216" className={wireDataClass(step.useMemRead || step.useMemWrite)} />
            <path d="M 936 198 L 936 74 L 920 74" className={wireDataClass(step.useWriteback && step.control.resultSrc === 0)} />

            {/* U6.read_data -> U7.d1 */}
            <path d="M 1078 232 L 1110 232 L 1110 98 L 920 98" className={wireDataClass(step.useMemRead)} />

            {/* U7.Resultado_Final -> U1.di */}
            <path d="M 848 84 L 344 84 L 344 190 L 366 190" className={wireDataClass(step.useWriteback)} markerEnd={step.useWriteback ? 'url(#arrow-lime)' : undefined} />
          </g>

          {/* ================= CONTROL & BRANCH SIGNALS ================= */}
          <g fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            {/* U2.alu_control -> U5 */}
            <path d="M 526 396 L 788 396 L 788 242 L 806 242" className={wireCtrlClass(true)} />
            {/* U2.alu_src -> U3.sel */}
            <path d="M 526 414 L 736 414 L 736 318" className={wireCtrlClass(step.control.aluSrc === 1)} />
            {/* U2.reg_write -> U1.we */}
            <path d="M 526 432 L 542 432 L 542 214 L 366 214" className={wireCtrlClass(step.control.regWrite === 1)} />
            {/* U2.mem_write -> U6.mem_write */}
            <path d="M 526 450 L 948 450 L 948 244 L 964 244" className={wireCtrlClass(step.control.memWrite === 1)} />
            {/* U2.result_src -> U7.sel */}
            <path d="M 526 468 L 1126 468 L 1126 118 L 920 118" className={wireCtrlClass(step.control.resultSrc === 1)} />
            {/* U2.imm_src -> U8.sel */}
            <path d="M 526 484 L 552 484 L 552 354 L 428 354 L 428 336" className={wireCtrlClass(step.control.immSrc === 1)} />

            {/* Branch path: ALU_Result(0) -> U11 d0 & inverter d1 */}
            <path d="M 922 198 L 922 592 L 474 592" className={wireBranchCtrlClass(step.useBranchPath)} />
            {/* Inverter tap to d1 */}
            <path d="M 548 592 L 548 570 L 520 570" className={wireBranchCtrlClass(step.useBranchPath && step.control.brNeg === 1)} />
            <path d="M 498 570 L 474 570" className={wireBranchCtrlClass(step.useBranchPath && step.control.brNeg === 1)} />
            {/* U2.br_neg -> U11.sel */}
            <path d="M 526 516 L 538 516 L 538 548 L 474 548" className={wireBranchCtrlClass(step.useBranchPath && step.control.brNeg === 1)} />
            {/* U2.branch -> AND */}
            <path d="M 526 500 L 560 500 L 560 632 L 352 632 L 352 592 L 334 592" className={wireBranchCtrlClass(step.useBranchPath)} />
            {/* U11.y -> AND */}
            <path d="M 396 574 L 334 574" className={wireBranchCtrlClass(step.useBranchPath)} />
            {/* AND -> U14.sel */}
            <path d="M 294 582 L 194 582 L 194 440 L 178 440" className={wireBranchCtrlClass(step.takeBranch)} markerEnd={step.takeBranch ? 'url(#arrow-pink)' : undefined} />
          </g>

          {/* Inverter Triangle on ALU_Result(0) -> U11.d1 */}
          <g>
            <polygon
              points="520,562 520,578 504,570"
              fill="#1c1e21"
              stroke={step.useBranchPath && step.control.brNeg === 1 ? '#fa3abf' : '#3b3e45'}
              strokeWidth="1.4"
            />
            <circle
              cx="501"
              cy="570"
              r="3"
              fill="#121317"
              stroke={step.useBranchPath && step.control.brNeg === 1 ? '#fa3abf' : '#3b3e45'}
              strokeWidth="1.4"
            />
          </g>

          {/* ================= HARDWARE UNITS (U1..U18 + AND) ================= */}
          {/* U16 pc_register */}
          <g onClick={() => setSelectedBlock('U16')} className="cursor-pointer">
            <rect x="20" y="132" width="76" height="106" rx="4" {...blockBoxProps('U16')} />
            <text x="58" y="152" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U16')}>U16</text>
            <text x="58" y="167" textAnchor="middle" fontSize="9.5" fill={subFill('U16')}>pc_register</text>
            <text x="58" y="192" textAnchor="middle" fontSize="10" fill="#a8ff53">{step.pcHex}</text>
            <text x="42" y="232" textAnchor="middle" fontSize="8.5" fill="#878c99">next_pc</text>
          </g>

          {/* U9 instruction_memory_2 */}
          <g onClick={() => setSelectedBlock('U9')} className="cursor-pointer">
            <rect x="146" y="70" width="126" height="70" rx="4" {...blockBoxProps('U9')} />
            <text x="209" y="88" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U9')}>U9</text>
            <text x="209" y="102" textAnchor="middle" fontSize="9.5" fill={subFill('U9')}>instruction_memory_2</text>
            <text x="209" y="124" textAnchor="middle" fontSize="10" fill="#a8ff53">0x{step.hex}</text>
          </g>

          {/* U15 pc_adder */}
          <g onClick={() => setSelectedBlock('U15')} className="cursor-pointer">
            <rect x="102" y="282" width="84" height="98" rx="4" {...blockBoxProps('U15')} />
            <text x="144" y="302" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U15')}>U15</text>
            <text x="144" y="317" textAnchor="middle" fontSize="9.5" fill={subFill('U15')}>pc_adder</text>
            <text x="144" y="340" textAnchor="middle" fontSize="10" fill="#e5e7eb">next:</text>
            <text x="144" y="356" textAnchor="middle" fontSize="10" fill="#a8ff53">{fmtShortHex(step.nextPc)}</text>
          </g>

          {/* U14 mux2to1_32bit */}
          <g onClick={() => setSelectedBlock('U14')} className="cursor-pointer">
            <rect x="104" y="414" width="74" height="84" rx="4" {...blockBoxProps('U14')} />
            <text x="141" y="434" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U14')}>U14</text>
            <text x="141" y="448" textAnchor="middle" fontSize="8.5" fill={subFill('U14')}>mux2to1_32</text>
            <text x="141" y="472" textAnchor="middle" fontSize="10" fill="#a8ff53">
              {step.pcIncrement >= 0 ? `+${step.pcIncrement}` : `${step.pcIncrement}`}
            </text>
            <text x="141" y="489" textAnchor="middle" fontSize="8.5" fill="#878c99">sel={step.takeBranch ? '1' : '0'}</text>
          </g>

          {/* U18 const_4_gen */}
          <g onClick={() => setSelectedBlock('U18')} className="cursor-pointer">
            <rect x="92" y="550" width="80" height="54" rx="4" {...blockBoxProps('U18')} />
            <text x="132" y="568" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U18')}>U18</text>
            <text x="132" y="582" textAnchor="middle" fontSize="9" fill={subFill('U18')}>const_4_gen</text>
            <text x="132" y="596" textAnchor="middle" fontSize="9.5" fill="#d9f07c">+4 bytes</text>
          </g>

          {/* U13 branch_imm_gen */}
          <g onClick={() => setSelectedBlock('U13')} className="cursor-pointer">
            <rect x="214" y="444" width="90" height="66" rx="4" {...blockBoxProps('U13')} />
            <text x="259" y="462" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U13')}>U13</text>
            <text x="259" y="476" textAnchor="middle" fontSize="8.5" fill={subFill('U13')}>branch_imm_gen</text>
            <text x="259" y="497" textAnchor="middle" fontSize="10" fill={step.useBranchPath ? '#a8ff53' : '#6b7280'}>
              {step.useBranchPath ? `${step.immBExt}B` : '—'}
            </text>
          </g>

          {/* U1 BancoDeRegistros */}
          <g onClick={() => setSelectedBlock('U1')} className="cursor-pointer">
            <rect x="366" y="94" width="138" height="136" rx="4" {...blockBoxProps('U1')} />
            <text x="435" y="114" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U1')}>U1</text>
            <text x="435" y="129" textAnchor="middle" fontSize="10" fill={subFill('U1')}>BancoDeRegistros</text>
            <text x="374" y="116" fontSize="8.5" fill="#878c99">a1:x{step.rs1}</text>
            <text x="374" y="142" fontSize="8.5" fill="#878c99">a2:x{step.rs2}</text>
            <text x="374" y="168" fontSize="8.5" fill="#878c99">ad:x{step.rd}</text>
            <text x="374" y="194" fontSize="8.5" fill="#878c99">di</text>
            <text x="374" y="218" fontSize="8.5" fill={step.control.regWrite ? '#a8ff53' : '#878c99'}>we={step.control.regWrite}</text>
            <text x="496" y="132" textAnchor="end" fontSize="9" fill="#d9f07c">do1: {step.do1}</text>
            <text x="496" y="188" textAnchor="end" fontSize="9" fill="#d9f07c">do2: {step.do2}</text>
          </g>

          {/* U8 mux2to1_5bit */}
          <g onClick={() => setSelectedBlock('U8')} className="cursor-pointer">
            <rect x="392" y="264" width="74" height="72" rx="4" {...blockBoxProps('U8')} />
            <text x="429" y="282" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U8')}>U8</text>
            <text x="429" y="296" textAnchor="middle" fontSize="8.5" fill={subFill('U8')}>mux2to1_5b</text>
            <text x="429" y="316" textAnchor="middle" fontSize="9.5" fill="#e5e7eb">y={step.u8Out}</text>
            <text x="429" y="329" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.immSrc}</text>
          </g>

          {/* U17 conca */}
          <g onClick={() => setSelectedBlock('U17')} className="cursor-pointer">
            <rect x="490" y="264" width="66" height="66" rx="4" {...blockBoxProps('U17')} />
            <text x="523" y="283" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U17')}>U17</text>
            <text x="523" y="297" textAnchor="middle" fontSize="9" fill={subFill('U17')}>conca</text>
            <text x="523" y="317" textAnchor="middle" fontSize="9" fill="#9c9af2">
              0x{step.u17Imm12.toString(16).padStart(3, '0')}
            </text>
          </g>

          {/* U4 sign_extension */}
          <g onClick={() => setSelectedBlock('U4')} className="cursor-pointer">
            <rect x="580" y="266" width="92" height="62" rx="4" {...blockBoxProps('U4')} />
            <text x="626" y="284" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U4')}>U4</text>
            <text x="626" y="298" textAnchor="middle" fontSize="8.5" fill={subFill('U4')}>sign_extension</text>
            <text x="626" y="318" textAnchor="middle" fontSize="9.5" fill={step.useImmPath ? '#a8ff53' : '#6b7280'}>
              {step.useImmPath ? step.immExt : '—'}
            </text>
          </g>

          {/* U2 control_decoder_mejorado */}
          <g onClick={() => setSelectedBlock('U2')} className="cursor-pointer">
            <rect x="392" y="382" width="134" height="146" rx="4" {...blockBoxProps('U2')} />
            <text x="459" y="400" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U2')}>U2</text>
            <text x="459" y="414" textAnchor="middle" fontSize="8.5" fill={subFill('U2')}>control_decoder_mejorado</text>
            <text x="459" y="440" textAnchor="middle" fontSize="10" fill="#9c9af2">
              {step.mnemonic} (Tipo {step.tipo})
            </text>
            <text x="459" y="460" textAnchor="middle" fontSize="9" fill="#d7d9dd">
              ALU: {step.control.aluControlLabel}
            </text>
            <text x="459" y="478" textAnchor="middle" fontSize="8.5" fill="#878c99">
              rw={step.control.regWrite} mw={step.control.memWrite} as={step.control.aluSrc}
            </text>
            <text x="459" y="494" textAnchor="middle" fontSize="8.5" fill="#878c99">
              rs={step.control.resultSrc} im={step.control.immSrc} br={step.control.branch}
            </text>
          </g>

          {/* U3 mux2to1_32bit */}
          <g onClick={() => setSelectedBlock('U3')} className="cursor-pointer">
            <rect x="700" y="240" width="72" height="78" rx="4" {...blockBoxProps('U3')} />
            <text x="736" y="259" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U3')}>U3</text>
            <text x="736" y="273" textAnchor="middle" fontSize="8.5" fill={subFill('U3')}>mux2to1_32</text>
            <text x="736" y="294" textAnchor="middle" fontSize="9.5" fill="#a8ff53">{fmtShortHex(step.aluB)}</text>
            <text x="736" y="309" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.aluSrc}</text>
          </g>

          {/* U5 alu_32bit */}
          <g onClick={() => setSelectedBlock('U5')} className="cursor-pointer">
            <rect x="806" y="156" width="102" height="104" rx="4" {...blockBoxProps('U5')} />
            <text x="857" y="176" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U5')}>U5</text>
            <text x="857" y="191" textAnchor="middle" fontSize="9.5" fill={subFill('U5')}>alu_32bit</text>
            <text x="857" y="213" textAnchor="middle" fontSize="9.5" fill="#9c9af2">{step.control.aluControlLabel}</text>
            <text x="857" y="232" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#a8ff53">
              {fmtShortHex(step.aluResult)}
            </text>
            <text x="857" y="248" textAnchor="middle" fontSize="8.5" fill="#878c99">
              bit0={step.aluBit0}
            </text>
          </g>

          {/* U6 data_memory */}
          <g onClick={() => setSelectedBlock('U6')} className="cursor-pointer">
            <rect x="964" y="192" width="114" height="104" rx="4" {...blockBoxProps('U6')} />
            <text x="1021" y="212" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U6')}>U6</text>
            <text x="1021" y="227" textAnchor="middle" fontSize="9.5" fill={subFill('U6')}>data_memory</text>
            <text x="1021" y="250" textAnchor="middle" fontSize="9.5" fill={step.useMemRead || step.useMemWrite ? '#a8ff53' : '#6b7280'}>
              {step.useMemRead
                ? `LW → ${step.readData}`
                : step.useMemWrite
                ? `SW [${step.aluResult}]=${step.do2}`
                : 'Inactiva'}
            </text>
            <text x="1021" y="274" textAnchor="middle" fontSize="8.5" fill="#878c99">
              we={step.control.memWrite}
            </text>
          </g>

          {/* U7 mux2to1_32bit */}
          <g onClick={() => setSelectedBlock('U7')} className="cursor-pointer">
            <rect x="848" y="54" width="72" height="76" rx="4" {...blockBoxProps('U7')} />
            <text x="884" y="73" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U7')}>U7</text>
            <text x="884" y="87" textAnchor="middle" fontSize="8.5" fill={subFill('U7')}>mux2to1_32</text>
            <text x="884" y="106" textAnchor="middle" fontSize="9.5" fill={step.useWriteback ? '#a8ff53' : '#6b7280'}>
              {step.useWriteback ? fmtShortHex(step.resultadoFinal) : '—'}
            </text>
            <text x="884" y="121" textAnchor="middle" fontSize="8" fill="#878c99">sel={step.control.resultSrc}</text>
          </g>

          {/* U11 mux2to1_1bit */}
          <g onClick={() => setSelectedBlock('U11')} className="cursor-pointer">
            <rect x="396" y="540" width="78" height="68" rx="4" {...blockBoxProps('U11')} />
            <text x="435" y="558" textAnchor="middle" fontSize="11" fontWeight="700" fill={tagFill('U11')}>U11</text>
            <text x="435" y="572" textAnchor="middle" fontSize="8.5" fill={subFill('U11')}>mux2to1_1bit</text>
            <text x="435" y="594" textAnchor="middle" fontSize="9.5" fill={step.useBranchPath ? '#fa3abf' : '#6b7280'}>
              y={step.u11Out}
            </text>
          </g>

          {/* AND Gate */}
          <g onClick={() => setSelectedBlock('AND')} className="cursor-pointer">
            <path
              d="M 334 562 L 314 562 A 20 20 0 0 0 314 602 L 334 602 Z"
              fill={selectedBlock === 'AND' ? '#23272e' : '#1c1e21'}
              stroke={
                selectedBlock === 'AND'
                  ? '#a8ff53'
                  : step.takeBranch
                  ? '#fa3abf'
                  : '#3b3e45'
              }
              strokeWidth={selectedBlock === 'AND' ? 2 : 1.4}
            />
            <text x="318" y="586" textAnchor="middle" fontSize="9" fontWeight="700" fill={step.takeBranch ? '#fa3abf' : '#878c99'}>
              AND
            </text>
          </g>

          {/* Floating Wire Labels */}
          <text x="580" y="76" fontSize="9.5" fill={step.useWriteback ? '#a8ff53' : '#6b7280'}>
            Resultado_Final(31:0) = {fmtShortHex(step.resultadoFinal)}
          </text>
          <text x="616" y="121" fontSize="9.5" fill="#d9f07c">
            do1 = {step.do1}
          </text>
          <text x="616" y="177" fontSize="9.5" fill="#d9f07c">
            do2 = {step.do2}
          </text>
          <text x="275" y="242" fontSize="9" fill="#9c9af2">
            INSTRU(31:0)
          </text>
          <text x="706" y="585" fontSize="9" fill={step.useBranchPath ? '#fa3abf' : '#6b7280'}>
            ALU_Result(0) = {step.aluBit0}
          </text>
        </svg>

        {/* Legend */}
        <div className="mt-2 pt-2 border-t border-[#272a2e] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#878c99]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[#a8ff53]" />
              <span>Bus de datos activo (32b/5b)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[#9c9af2]" />
              <span>Señal de control activa</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[#fa3abf]" />
              <span>Lógica de salto (Branch)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-0.5 bg-[#272a2e]" />
              <span>Camino inactivo en este ciclo</span>
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[#b5b8c0]">
            <Info className="w-3.5 h-3.5 text-[#a8ff53]" />
            Clic en cualquier unidad U1..U18 para inspeccionar sus puertos
          </span>
        </div>
      </div>

      {/* Bottom Inspector: Selected Block + Live Register/RAM State */}
      <div className="p-4 border-t border-[#272a2e] bg-[#1c1e21] grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Selected Block Inspector */}
        <div className="lg:col-span-6 p-3.5 rounded-[4px] bg-[#121317] border border-[#272a2e] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-mono text-[13px] font-semibold text-[#a8ff53]">
                {blockInfo.title}
              </h3>
              <p className="text-[11px] font-mono text-[#9c9af2]">
                Entidad VHDL: {blockInfo.entity}
              </p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-[4px] font-mono text-[11px] border ${
                activeSet.has(selectedBlock)
                  ? 'bg-[#a8ff53]/15 border-[#a8ff53]/40 text-[#a8ff53]'
                  : 'bg-[#1c1e21] border-[#272a2e] text-[#878c99]'
              }`}
            >
              {activeSet.has(selectedBlock) ? 'ACTIVO EN ESTE CICLO' : 'EN REPOSO'}
            </span>
          </div>

          <p className="text-[12px] text-[#878c99] leading-relaxed">
            {blockInfo.role}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[11px]">
            <div className="space-y-1">
              <span className="text-[#878c99] uppercase tracking-wider text-[10px]">
                Entradas
              </span>
              {blockInfo.inputs.length === 0 ? (
                <div className="p-2 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] text-[#878c99]">
                  Sin entradas externas
                </div>
              ) : (
                blockInfo.inputs.map((inp) => (
                  <div
                    key={inp.name}
                    className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#272a2e] flex flex-col"
                  >
                    <span className="text-[#878c99] text-[10px]">{inp.name}</span>
                    <span className="text-[#e5e7eb] truncate">{inp.value}</span>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-1">
              <span className="text-[#878c99] uppercase tracking-wider text-[10px]">
                Salidas
              </span>
              {blockInfo.outputs.map((out) => (
                <div
                  key={out.name}
                  className="p-1.5 rounded-[4px] bg-[#1c1e21] border border-[#3b3e45] flex flex-col"
                >
                  <span className="text-[#9c9af2] text-[10px]">{out.name}</span>
                  <span className="text-[#a8ff53] font-semibold truncate">{out.value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Live Cycle State: Variables in Registers & RAM */}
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
                <span className="px-2 py-0.5 rounded-[4px] bg-[#a8ff53]/15 border border-[#a8ff53]/40 text-[#a8ff53]">
                  Escritura x{step.changedReg}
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
                const dispReg =
                  v.varType === 'unsigned' ? String(regVal >>> 0) : String(regVal);
                const dispRam =
                  v.varType === 'unsigned' ? String(ramVal >>> 0) : String(ramVal);
                return (
                  <div
                    key={v.name}
                    className={`p-2 rounded-[4px] border transition-colors ${
                      regChanged || ramChanged
                        ? 'bg-[#1c1e21] border-[#a8ff53]'
                        : 'bg-[#1c1e21] border-[#272a2e]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#e5e7eb] font-semibold">
                        {v.name}{' '}
                        <span className="text-[#878c99] font-normal">({v.varType})</span>
                      </span>
                      <span className="text-[#9c9af2]">
                        x{v.reg} · RAM[{v.ramAddr}]
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px]">
                      <span className={regChanged ? 'text-[#a8ff53] font-bold' : 'text-[#d7d9dd]'}>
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
