import { VariableSymbol } from '../semantic';
import type { AssembledLine, ExtraSimInit, InstrCategory } from '../types';
import { decodeMipsFields, toHex32 } from './encoder';
import { formatMipsReg } from './isa';

export type MipsBlockId =
  | 'PC'
  | 'PC4'
  | 'IMEM'
  | 'CTRL'
  | 'REGDST'
  | 'REGFILE'
  | 'EXT'
  | 'SHL2'
  | 'BR_ADD'
  | 'ALUSRC'
  | 'ALU'
  | 'BR_LOGIC'
  | 'PCSRC'
  | 'DMEM'
  | 'MEMTOREG';

export interface MipsControlSignals {
  regWrite: 0 | 1;
  regDst: 0 | 1; // 1 = rd (R-type), 0 = rt (I/L-type)
  aluSrc: 0 | 1; // 1 = ExtImm (I/L/S), 0 = RD2 (R/B)
  memWrite: 0 | 1;
  memToReg: 0 | 1; // 1 = ReadData (LW), 0 = ALUResult
  zeroExt: 0 | 1; // 1 = ANDI/ORI/XORI
  branch: 0 | 1; // 1 = BEQ/BNE
  branchNE: 0 | 1; // 1 = BNE, 0 = BEQ
  aluControlLabel: string;
}

export interface MipsTraceStep {
  cycle: number;
  pc: number;
  pcHex: string;
  pcPlus4: number;
  word: number;
  hex: string;
  mnemonic: string;
  tipo: InstrCategory;
  asmText: string;
  cLine?: number;
  comment?: string;
  // Decoded instruction fields
  opcode: number;
  rs: number;
  rt: number;
  rd: number;
  shamt: number;
  funct: number;
  imm16: number;
  // Control unit outputs
  control: MipsControlSignals;
  // Wire values
  rd1: number;
  rd2: number;
  writeReg: number;
  extImm: number;
  branchOffset: number; // extImm << 2
  pcBranch: number; // pcPlus4 + branchOffset
  srcB: number;
  aluResult: number;
  zeroFlag: boolean;
  takeBranch: boolean;
  nextPc: number;
  readData: number;
  writeBackData: number;
  // Active path & block highlights
  activeBlocks: MipsBlockId[];
  useImmPath: boolean;
  useRs2ToAlu: boolean;
  useShamt: boolean;
  useMemRead: boolean;
  useMemWrite: boolean;
  useWriteback: boolean;
  useBranchPath: boolean;
  // Snapshots
  registersBefore: number[];
  registersAfter: number[];
  changedReg: number | null;
  ramAfter: Record<number, number>;
  changedRamAddr: number | null;
  isHalt: boolean;
}

export interface MipsTraceResult {
  steps: MipsTraceStep[];
  halted: boolean;
  truncated: boolean;
  infiniteLoopDetected: boolean;
  error?: string;
}

function signExtend16(val: number): number {
  return (val << 16) >> 16;
}

export function generateMipsTrace(
  listado: AssembledLine[],
  variables: VariableSymbol[],
  initialInputs: Record<string, number>,
  maxTraceSteps = 5000,
  extraInit?: ExtraSimInit
): MipsTraceResult {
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

  const steps: MipsTraceStep[] = [];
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
      decoded = decodeMipsFields(line.word);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      break;
    }

    const w = line.word >>> 0;
    const opcode = (w >>> 26) & 0x3f;
    const rs = (w >>> 21) & 0x1f;
    const rt = (w >>> 16) & 0x1f;
    const rd = (w >>> 11) & 0x1f;
    const shamt = (w >>> 6) & 0x1f;
    const funct = w & 0x3f;
    const imm16 = w & 0xffff;

    const registersBefore = Array.from(registers);
    const rd1 = registers[rs] | 0;
    const rd2 = registers[rt] | 0;

    const isR = decoded.tipo === 'R';
    const isI = decoded.tipo === 'I';
    const isL = decoded.tipo === 'L';
    const isS = decoded.tipo === 'S';
    const isB = decoded.tipo === 'B';

    const zeroExt: 0 | 1 =
      decoded.mnemonic === 'ANDI' ||
      decoded.mnemonic === 'ORI' ||
      decoded.mnemonic === 'XORI'
        ? 1
        : 0;
    const regWrite: 0 | 1 = isR || isI || isL ? 1 : 0;
    const regDst: 0 | 1 = isR ? 1 : 0;
    const aluSrc: 0 | 1 = isI || isL || isS ? 1 : 0;
    const memWrite: 0 | 1 = isS ? 1 : 0;
    const memToReg: 0 | 1 = isL ? 1 : 0;
    const branch: 0 | 1 = isB ? 1 : 0;
    const branchNE: 0 | 1 = decoded.mnemonic === 'BNE' ? 1 : 0;

    const aluControlLabel =
      isL || isS
        ? 'ADD'
        : isB
        ? 'SUB (EQ?)'
        : decoded.mnemonic === 'ADDI'
        ? 'ADD'
        : decoded.mnemonic === 'ADDIU'
        ? 'ADDU'
        : decoded.mnemonic === 'SLTI'
        ? 'SLT'
        : decoded.mnemonic === 'SLTIU'
        ? 'SLTU'
        : decoded.mnemonic === 'ANDI'
        ? 'AND'
        : decoded.mnemonic === 'ORI'
        ? 'OR'
        : decoded.mnemonic === 'XORI'
        ? 'XOR'
        : decoded.mnemonic;

    const control: MipsControlSignals = {
      regWrite,
      regDst,
      aluSrc,
      memWrite,
      memToReg,
      zeroExt,
      branch,
      branchNE,
      aluControlLabel,
    };

    const writeReg = regDst === 1 ? rd : rt;
    const extImm = zeroExt === 1 ? imm16 : signExtend16(imm16);
    const srcB = aluSrc === 1 ? extImm : rd2;

    const useShamt =
      decoded.mnemonic === 'SLL' ||
      decoded.mnemonic === 'SRL' ||
      decoded.mnemonic === 'SRA';

    // ALU execution
    let aluResult = 0;
    switch (decoded.mnemonic) {
      case 'ADD':
      case 'ADDU':
      case 'ADDI':
      case 'ADDIU':
      case 'LW':
      case 'SW':
        aluResult = (rd1 + srcB) | 0;
        break;
      case 'SUB':
      case 'SUBU':
      case 'BEQ':
      case 'BNE':
        aluResult = (rd1 - rd2) | 0;
        break;
      case 'AND':
      case 'ANDI':
        aluResult = rd1 & srcB;
        break;
      case 'OR':
      case 'ORI':
        aluResult = rd1 | srcB;
        break;
      case 'XOR':
      case 'XORI':
        aluResult = rd1 ^ srcB;
        break;
      case 'NOR':
        aluResult = ~(rd1 | rd2);
        break;
      case 'SLT':
      case 'SLTI':
        aluResult = rd1 < srcB ? 1 : 0;
        break;
      case 'SLTU':
      case 'SLTIU':
        aluResult = (rd1 >>> 0) < (srcB >>> 0) ? 1 : 0;
        break;
      case 'SLL':
        aluResult = rd2 << shamt;
        break;
      case 'SRL':
        aluResult = (rd2 >>> shamt) | 0;
        break;
      case 'SRA':
        aluResult = rd2 >> shamt;
        break;
      case 'SLLV':
        aluResult = rd2 << (rd1 & 0x1f);
        break;
      case 'SRLV':
        aluResult = (rd2 >>> (rd1 & 0x1f)) | 0;
        break;
      case 'SRAV':
        aluResult = rd2 >> (rd1 & 0x1f);
        break;
    }

    const zeroFlag = aluResult === 0;
    const takeBranch = branch === 1 && (branchNE === 1 ? !zeroFlag : zeroFlag);

    // Data Memory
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
        ram.set(aluResult, rd2 | 0);
        changedRamAddr = aluResult;
      }
    }

    const writeBackData = memToReg === 1 ? readData : aluResult;

    let changedReg: number | null = null;
    if (regWrite === 1 && writeReg !== 0 && !error) {
      registers[writeReg] = writeBackData | 0;
      changedReg = writeReg;
    }
    registers[0] = 0;

    const pcPlus4 = (pc + 4) | 0;
    const branchOffset = (signExtend16(imm16) << 2) | 0;
    const pcBranch = (pcPlus4 + branchOffset) | 0;
    const nextPc = takeBranch ? pcBranch : pcPlus4;

    const isHalt =
      decoded.mnemonic === 'BEQ' &&
      rs === 0 &&
      rt === 0 &&
      signExtend16(imm16) === -1;

    const activeBlocks: MipsBlockId[] = ['PC', 'PC4', 'IMEM', 'CTRL', 'REGFILE', 'ALU', 'PCSRC'];
    if (isI || isL || isS) {
      activeBlocks.push('EXT', 'ALUSRC');
    } else if (isR || isB) {
      activeBlocks.push('ALUSRC');
    }
    if (regWrite === 1) {
      activeBlocks.push('REGDST', 'MEMTOREG');
    }
    if (isL || isS) {
      activeBlocks.push('DMEM');
    }
    if (isB) {
      activeBlocks.push('EXT', 'SHL2', 'BR_ADD', 'BR_LOGIC');
    }

    const ramAfter: Record<number, number> = {};
    for (const [k, v] of ram.entries()) {
      ramAfter[k] = v;
    }

    steps.push({
      cycle,
      pc,
      pcHex: `0x${(pc >>> 0).toString(16).padStart(2, '0')}`,
      pcPlus4,
      word: w,
      hex: toHex32(w),
      mnemonic: decoded.mnemonic,
      tipo: decoded.tipo,
      asmText: line.asmText,
      cLine: line.cLine,
      comment: line.comment,
      opcode,
      rs,
      rt,
      rd,
      shamt,
      funct,
      imm16,
      control,
      rd1,
      rd2,
      writeReg,
      extImm,
      branchOffset,
      pcBranch,
      srcB,
      aluResult,
      zeroFlag,
      takeBranch,
      nextPc,
      readData,
      writeBackData,
      activeBlocks,
      useImmPath: aluSrc === 1,
      useRs2ToAlu: aluSrc === 0,
      useShamt,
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

export { formatMipsReg };
