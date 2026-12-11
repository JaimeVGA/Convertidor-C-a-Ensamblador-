import { VariableSymbol } from '../semantic';
import type { AssembledLine, ExtraSimInit, InstrCategory } from '../types';
import { decodeFields, toHex32 } from './encoder';

export type RiscvBlockId =
  | 'U16'
  | 'U9'
  | 'U1'
  | 'U8'
  | 'U17'
  | 'U4'
  | 'U2'
  | 'U3'
  | 'U5'
  | 'U6'
  | 'U7'
  | 'U11'
  | 'U13'
  | 'U14'
  | 'U15'
  | 'U18'
  | 'AND';

export interface RiscvControlSignals {
  aluControlCode: string; // 4-bit binary e.g. '0000'
  aluControlLabel: string; // e.g. 'ADD', 'SUB', 'EQ?'
  aluSrc: 0 | 1;
  regWrite: 0 | 1;
  memWrite: 0 | 1;
  resultSrc: 0 | 1;
  immSrc: 0 | 1;
  branch: 0 | 1;
  brNeg: 0 | 1;
}

export interface RiscvTraceStep {
  cycle: number;
  pc: number;
  pcHex: string;
  word: number;
  hex: string;
  mnemonic: string;
  tipo: InstrCategory;
  asmText: string;
  cLine?: number;
  comment?: string;
  // Decoded instruction slices matching schematic ports
  opcode: number;
  funct3: number;
  funct7: number;
  rs1: number; // INSTRU(19:15)
  rs2: number; // INSTRU(24:20)
  rd: number; // INSTRU(11:7)
  // Control decoder U2
  control: RiscvControlSignals;
  // Wire values (32-bit signed ints unless noted)
  do1: number;
  do2: number;
  u8Out: number; // 5-bit selected by U8 (Imm_SRC ? rd : rs2)
  u17Imm12: number; // 12-bit concatenated by U17
  immExt: number; // U4 Inmediato(31:0)
  aluB: number; // U3 y(31:0)
  aluResult: number; // U5 ALU_Result(31:0)
  aluBit0: 0 | 1; // ALU_Result(0)
  readData: number; // U6 read_data(31:0)
  resultadoFinal: number; // U7 Resultado_Final(31:0)
  immBExt: number; // U13 imm_b_ext(31:0)
  u11Out: 0 | 1; // U11 mux2to1_1bit output
  takeBranch: boolean; // AND(branch, u11Out) -> U14 sel
  pcIncrement: number; // U14 y(31:0)
  nextPc: number; // U15 next_pc(31:0)
  // Active path flags & blocks for visualization
  activeBlocks: RiscvBlockId[];
  useImmPath: boolean;
  useRs2ToAlu: boolean;
  useMemRead: boolean;
  useMemWrite: boolean;
  useWriteback: boolean;
  useBranchPath: boolean;
  // Architectural state snapshots after this cycle
  registersBefore: number[];
  registersAfter: number[];
  changedReg: number | null;
  ramAfter: Record<number, number>;
  changedRamAddr: number | null;
  isHalt: boolean;
}

export interface RiscvTraceResult {
  steps: RiscvTraceStep[];
  halted: boolean;
  truncated: boolean;
  infiniteLoopDetected: boolean;
  error?: string;
}

function getAluControl(mnemonic: string): { code: string; label: string } {
  switch (mnemonic) {
    case 'ADD':
    case 'ADDI':
    case 'LW':
    case 'SW':
      return { code: '0000', label: 'ADD' };
    case 'SUB':
      return { code: '0001', label: 'SUB' };
    case 'AND':
    case 'ANDI':
      return { code: '0010', label: 'AND' };
    case 'OR':
    case 'ORI':
      return { code: '0011', label: 'OR' };
    case 'XOR':
    case 'XORI':
      return { code: '0100', label: 'XOR' };
    case 'SLL':
    case 'SLLI':
      return { code: '0101', label: 'SLL' };
    case 'SRL':
    case 'SRLI':
      return { code: '0110', label: 'SRL' };
    case 'SRA':
    case 'SRAI':
      return { code: '0111', label: 'SRA' };
    case 'SLT':
    case 'SLTI':
    case 'BLT':
    case 'BGE':
      return { code: '1000', label: 'SLT' };
    case 'SLTU':
    case 'SLTIU':
    case 'BLTU':
    case 'BGEU':
      return { code: '1001', label: 'SLTU' };
    case 'BEQ':
    case 'BNE':
      return { code: '1010', label: 'EQ?' };
    default:
      return { code: '0000', label: mnemonic };
  }
}

export function generateRiscvTrace(
  listado: AssembledLine[],
  variables: VariableSymbol[],
  initialInputs: Record<string, number>,
  maxTraceSteps = 5000,
  extraInit?: ExtraSimInit
): RiscvTraceResult {
  const registers = new Int32Array(32);
  const ram = new Map<number, number>();

  for (const v of variables) {
    const initVal = initialInputs[v.name] ?? 0;
    ram.set(v.ramAddr, initVal | 0);
  }

  if (extraInit?.ram) {
    for (const [addrStr, val] of Object.entries(extraInit.ram)) {
      const addr = Number(addrStr);
      if (Number.isFinite(addr)) {
        ram.set(addr | 0, val | 0);
      }
    }
  }

  if (extraInit?.regs) {
    for (const [regStr, val] of Object.entries(extraInit.regs)) {
      const r = Number(regStr);
      if (Number.isInteger(r) && r > 0 && r < registers.length) {
        registers[r] = val | 0;
      }
    }
  }

  const lineMap = new Map<number, AssembledLine>();
  for (const line of listado) {
    lineMap.set(line.pc, line);
  }
  const endPc = listado.length > 0 ? listado[listado.length - 1].pc + 4 : 0;

  const steps: RiscvTraceStep[] = [];
  let pc = 0;
  let halted = false;
  let truncated = false;
  let error: string | undefined;

  for (let cycle = 0; cycle < maxTraceSteps; cycle++) {
    const line = lineMap.get(pc);
    if (!line) {
      if (listado.length > 0 && pc === endPc) {
        halted = true;
        break;
      }
      error = `El PC (0x${pc.toString(16)}) salió del rango del programa cargado.`;
      break;
    }

    let decoded;
    try {
      decoded = decodeFields(line.word);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      break;
    }

    const w = line.word >>> 0;
    const opcode = w & 0x7f;
    const rd = (w >>> 7) & 0x1f;
    const funct3 = (w >>> 12) & 0x7;
    const rs1 = (w >>> 15) & 0x1f;
    const rs2 = (w >>> 20) & 0x1f;
    const funct7 = (w >>> 25) & 0x7f;

    const registersBefore = Array.from(registers);
    const do1 = registers[rs1] | 0;
    const do2 = registers[rs2] | 0;

    const isR = decoded.tipo === 'R';
    const isI = decoded.tipo === 'I';
    const isL = decoded.tipo === 'L';
    const isS = decoded.tipo === 'S';
    const isB = decoded.tipo === 'B';

    const { code: aluControlCode, label: aluControlLabel } = getAluControl(
      decoded.mnemonic
    );
    const aluSrc: 0 | 1 = isI || isL || isS ? 1 : 0;
    const regWrite: 0 | 1 = isR || isI || isL ? 1 : 0;
    const memWrite: 0 | 1 = isS ? 1 : 0;
    const resultSrc: 0 | 1 = isL ? 1 : 0;
    const immSrc: 0 | 1 = isS ? 1 : 0;
    const branch: 0 | 1 = isB ? 1 : 0;
    const brNeg: 0 | 1 =
      decoded.mnemonic === 'BNE' ||
      decoded.mnemonic === 'BGE' ||
      decoded.mnemonic === 'BGEU'
        ? 1
        : 0;

    const control: RiscvControlSignals = {
      aluControlCode,
      aluControlLabel,
      aluSrc,
      regWrite,
      memWrite,
      resultSrc,
      immSrc,
      branch,
      brNeg,
    };

    // U8 (mux2to1_5bit) -> U17 (conca) -> U4 (sign_extension)
    const u8Out = immSrc === 1 ? rd : rs2;
    const u17Imm12 = ((funct7 << 5) | u8Out) & 0xfff;
    const immExt = (u17Imm12 << 20) >> 20;

    // Effective ALU operand B
    const effectiveImm = decoded.imm ?? immExt;
    const aluB = aluSrc === 1 ? effectiveImm : do2;

    // U5 ALU_Result(31:0)
    let aluResult = 0;
    switch (decoded.mnemonic) {
      case 'ADD':
      case 'ADDI':
      case 'LW':
      case 'SW':
        aluResult = (do1 + aluB) | 0;
        break;
      case 'SUB':
        aluResult = (do1 - aluB) | 0;
        break;
      case 'AND':
      case 'ANDI':
        aluResult = do1 & aluB;
        break;
      case 'OR':
      case 'ORI':
        aluResult = do1 | aluB;
        break;
      case 'XOR':
      case 'XORI':
        aluResult = do1 ^ aluB;
        break;
      case 'SLL':
      case 'SLLI':
        aluResult = do1 << (aluB & 0x1f);
        break;
      case 'SRL':
      case 'SRLI':
        aluResult = (do1 >>> (aluB & 0x1f)) | 0;
        break;
      case 'SRA':
      case 'SRAI':
        aluResult = do1 >> (aluB & 0x1f);
        break;
      case 'SLT':
      case 'SLTI':
      case 'BLT':
      case 'BGE':
        aluResult = do1 < aluB ? 1 : 0;
        break;
      case 'SLTU':
      case 'SLTIU':
      case 'BLTU':
      case 'BGEU':
        aluResult = (do1 >>> 0) < (aluB >>> 0) ? 1 : 0;
        break;
      case 'BEQ':
      case 'BNE':
        aluResult = do1 === aluB ? 1 : 0;
        break;
    }

    const aluBit0: 0 | 1 = (aluResult & 1) === 1 ? 1 : 0;
    const u11Out: 0 | 1 = brNeg === 1 ? ((aluBit0 ^ 1) as 0 | 1) : aluBit0;
    const takeBranch = branch === 1 && u11Out === 1;

    // U6 Data Memory (LW / SW)
    let readData = 0;
    let changedRamAddr: number | null = null;
    if (isL) {
      if (aluResult % 4 !== 0) {
        error = `Acceso desalineado en LW a la dirección ${aluResult}.`;
      } else {
        readData = (ram.get(aluResult) ?? 0) | 0;
      }
    } else if (isS) {
      if (aluResult % 4 !== 0) {
        error = `Acceso desalineado en SW a la dirección ${aluResult}.`;
      } else {
        ram.set(aluResult, do2 | 0);
        changedRamAddr = aluResult;
      }
    }

    // U7 Writeback mux
    const resultadoFinal = resultSrc === 1 ? readData : aluResult;

    // U1 Register writeback
    let changedReg: number | null = null;
    if (regWrite === 1 && rd !== 0 && !error) {
      registers[rd] = resultadoFinal | 0;
      changedReg = rd;
    }
    registers[0] = 0;

    // U13 branch_imm_gen, U14 mux2to1_32bit, U15 pc_adder
    const immBExt = isB ? decoded.imm ?? 0 : 0;
    const pcIncrement = takeBranch ? immBExt : 4;
    const nextPc = (pc + pcIncrement) | 0;

    const isHalt =
      decoded.mnemonic === 'BEQ' &&
      rs1 === 0 &&
      rs2 === 0 &&
      immBExt === 0;

    // Active blocks & wire flags
    const activeBlocks: RiscvBlockId[] = ['U16', 'U9', 'U2', 'U1', 'U5', 'U14', 'U15'];
    if (!takeBranch) {
      activeBlocks.push('U18');
    }
    if (isI || isL || isS) {
      activeBlocks.push('U8', 'U17', 'U4', 'U3');
    } else if (isR || isB) {
      activeBlocks.push('U3');
    }
    if (isL || isS) {
      activeBlocks.push('U6');
    }
    if (regWrite === 1) {
      activeBlocks.push('U7');
    }
    if (isB) {
      activeBlocks.push('U11', 'AND', 'U13');
    }

    const ramAfter: Record<number, number> = {};
    for (const [k, v] of ram.entries()) {
      ramAfter[k] = v;
    }

    steps.push({
      cycle,
      pc,
      pcHex: `0x${(pc >>> 0).toString(16).padStart(2, '0')}`,
      word: w,
      hex: toHex32(w),
      mnemonic: decoded.mnemonic,
      tipo: decoded.tipo,
      asmText: line.asmText,
      cLine: line.cLine,
      comment: line.comment,
      opcode,
      funct3,
      funct7,
      rs1,
      rs2,
      rd,
      control,
      do1,
      do2,
      u8Out,
      u17Imm12,
      immExt,
      aluB,
      aluResult,
      aluBit0,
      readData,
      resultadoFinal,
      immBExt,
      u11Out,
      takeBranch,
      pcIncrement,
      nextPc,
      activeBlocks,
      useImmPath: aluSrc === 1,
      useRs2ToAlu: aluSrc === 0,
      useMemRead: isL,
      useMemWrite: isS,
      useWriteback: regWrite === 1,
      useBranchPath: isB,
      registersBefore,
      registersAfter: Array.from(registers),
      changedReg,
      ramAfter,
      changedRamAddr,
      isHalt,
    });

    if (error) break;
    if (isHalt) {
      halted = true;
      break;
    }

    pc = nextPc;
  }

  if (!halted && !error && steps.length >= maxTraceSteps) {
    truncated = true;
  }

  return {
    steps,
    halted,
    truncated,
    infiniteLoopDetected: truncated,
    error,
  };
}
