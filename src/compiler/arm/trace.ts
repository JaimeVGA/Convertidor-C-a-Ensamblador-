import { VariableSymbol } from '../semantic';
import type { AssembledLine, CpsrFlags, ExtraSimInit, InstrCategory } from '../types';
import { decodeArmFields, toHex32 } from './encoder';
import { ARM_COND, ARM_COND_NAME, formatArmReg } from './isa';

export type ArmBlockId =
  | 'PC'
  | 'PC4'
  | 'PC8'
  | 'IMEM'
  | 'CTRL'
  | 'REGSRC1'
  | 'REGFILE'
  | 'EXT'
  | 'SHIFTER'
  | 'ALUSRC'
  | 'ALU'
  | 'CPSR'
  | 'COND'
  | 'BR_ADD'
  | 'PCSRC'
  | 'DMEM'
  | 'MEMTOREG';

export interface ArmControlSignals {
  regWrite: 0 | 1;
  memWrite: 0 | 1;
  memToReg: 0 | 1; // 1 = LDR, 0 = ALUResult
  aluSrc: 0 | 1; // 1 = ExtImm, 0 = ShiftedRm / Rm
  flagWrite: 0 | 1; // 1 = CMP / CMPI
  branch: 0 | 1; // 1 = B{cond}
  regSrc1: 0 | 1; // 1 = STR (RA2 = Rd), 0 = Rm/Rs
  useShifter: 0 | 1; // 1 = LSL/LSR/ASR/LSLI/LSRI/ASRI
  immSrc: 'rot8' | 'imm12' | 'imm24' | 'shamt';
  aluControlLabel: string;
}

export interface ArmTraceStep {
  cycle: number;
  pc: number;
  pcHex: string;
  pcPlus4: number;
  pcPlus8: number;
  word: number;
  hex: string;
  mnemonic: string;
  tipo: InstrCategory;
  asmText: string;
  cLine?: number;
  comment?: string;
  // Decoded ARM32 slices
  cond: number;
  condName: string;
  rn: number;
  rd: number;
  rm: number;
  rs: number;
  imm: number;
  // Control unit
  control: ArmControlSignals;
  // Datapath wire values
  ra1: number;
  ra2: number;
  rd1: number;
  rd2: number;
  extImm: number;
  shiftedVal: number;
  srcB: number;
  aluResult: number;
  flagsBefore: CpsrFlags;
  flagsAfter: CpsrFlags;
  condMet: boolean;
  takeBranch: boolean;
  branchTarget: number;
  nextPc: number;
  readData: number;
  writeBackData: number;
  // Active path & block highlights
  activeBlocks: ArmBlockId[];
  useImmPath: boolean;
  useShifter: boolean;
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

export interface ArmTraceResult {
  steps: ArmTraceStep[];
  halted: boolean;
  truncated: boolean;
  infiniteLoopDetected: boolean;
  error?: string;
}

function evaluateArmCond(cond: number, flags: CpsrFlags): boolean {
  switch (cond) {
    case ARM_COND.EQ:
      return flags.Z;
    case ARM_COND.NE:
      return !flags.Z;
    case ARM_COND.HS:
      return flags.C;
    case ARM_COND.LO:
      return !flags.C;
    case ARM_COND.HI:
      return flags.C && !flags.Z;
    case ARM_COND.LS:
      return !flags.C || flags.Z;
    case ARM_COND.GE:
      return flags.N === flags.V;
    case ARM_COND.LT:
      return flags.N !== flags.V;
    case ARM_COND.GT:
      return !flags.Z && flags.N === flags.V;
    case ARM_COND.LE:
      return flags.Z || flags.N !== flags.V;
    case ARM_COND.AL:
      return true;
    default:
      return false;
  }
}

export function generateArmTrace(
  listado: AssembledLine[],
  variables: VariableSymbol[],
  initialInputs: Record<string, number>,
  maxTraceSteps = 5000,
  extraInit?: ExtraSimInit
): ArmTraceResult {
  const registers = new Int32Array(16);
  const ram = new Map<number, number>();
  const flags: CpsrFlags = { N: false, Z: false, C: false, V: false };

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
      if (Number.isInteger(r) && r >= 0 && r < 15) {
        registers[r] = val | 0;
      }
    }
  }

  const lineMap = new Map<number, AssembledLine>();
  for (const line of listado) {
    lineMap.set(line.pc, line);
  }
  const endPc = listado.length > 0 ? listado[listado.length - 1].pc + 4 : 0;

  const steps: ArmTraceStep[] = [];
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
      decoded = decodeArmFields(line.word);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      break;
    }

    const w = line.word >>> 0;
    const cond = decoded.cond ?? ARM_COND.AL;
    const condName = ARM_COND_NAME[cond] ?? 'AL';
    const flagsBefore: CpsrFlags = { ...flags };
    const registersBefore = Array.from(registers);

    const isB = decoded.tipo === 'B';
    const isL = decoded.tipo === 'L';
    const isS = decoded.tipo === 'S';
    const isI = decoded.tipo === 'I';
    const isCmp = decoded.mnemonic === 'CMP' || decoded.mnemonic === 'CMPI';
    const isShiftReg =
      decoded.mnemonic === 'LSL' ||
      decoded.mnemonic === 'LSR' ||
      decoded.mnemonic === 'ASR';
    const isShiftImm =
      decoded.mnemonic === 'LSLI' ||
      decoded.mnemonic === 'LSRI' ||
      decoded.mnemonic === 'ASRI';
    const useShifterFlag: 0 | 1 = isShiftReg || isShiftImm ? 1 : 0;

    const rd = decoded.rd ?? ((w >>> 12) & 0xf);
    const rn = decoded.rs1 ?? ((w >>> 16) & 0xf);
    const rm = decoded.rs2 ?? (w & 0xf);
    const rs = (w >>> 8) & 0xf;
    const imm = decoded.imm ?? 0;

    const regWrite: 0 | 1 = !isB && !isS && !isCmp ? 1 : 0;
    const memWrite: 0 | 1 = isS ? 1 : 0;
    const memToReg: 0 | 1 = isL ? 1 : 0;
    const aluSrc: 0 | 1 = isI || isL || isS ? 1 : 0;
    const flagWrite: 0 | 1 = isCmp ? 1 : 0;
    const branch: 0 | 1 = isB ? 1 : 0;
    const regSrc1: 0 | 1 = isS ? 1 : 0;
    const immSrc: ArmControlSignals['immSrc'] = isB
      ? 'imm24'
      : isL || isS
      ? 'imm12'
      : isShiftImm
      ? 'shamt'
      : 'rot8';

    const aluControlLabel = isL || isS
      ? 'ADD (Base+Off)'
      : isCmp
      ? 'CMP (Rn-Op2)'
      : isB
      ? `B${condName === 'AL' ? '' : condName}`
      : decoded.mnemonic.replace(/I$/, '');

    const control: ArmControlSignals = {
      regWrite,
      memWrite,
      memToReg,
      aluSrc,
      flagWrite,
      branch,
      regSrc1,
      useShifter: useShifterFlag,
      immSrc,
      aluControlLabel,
    };

    const ra1 = rn;
    const ra2 = isS ? (decoded.rs2 ?? rd) : rm;
    const rd1 = registers[ra1] | 0;
    const rd2 = registers[ra2] | 0;

    const extImm = imm;
    let shiftedVal = isShiftImm ? rd1 : rd2;
    let srcB = aluSrc === 1 ? extImm : rd2;
    let aluResult = 0;

    const pcPlus4 = (pc + 4) | 0;
    const pcPlus8 = (pc + 8) | 0;
    const condMet = isB ? evaluateArmCond(cond, flagsBefore) : true;
    const takeBranch = isB && condMet;
    const branchTarget = isB ? (pcPlus8 + (imm << 2)) | 0 : pcPlus4;

    if (!isB) {
      switch (decoded.mnemonic) {
        case 'ADD':
          aluResult = (rd1 + rd2) | 0;
          break;
        case 'SUB':
          aluResult = (rd1 - rd2) | 0;
          break;
        case 'AND':
          aluResult = rd1 & rd2;
          break;
        case 'ORR':
          aluResult = rd1 | rd2;
          break;
        case 'EOR':
          aluResult = rd1 ^ rd2;
          break;
        case 'MOV':
          aluResult = rd1;
          break;
        case 'MVN':
          aluResult = ~rd1;
          break;
        case 'CMP': {
          const a = rd1 | 0;
          const b = rd2 | 0;
          const res = (a - b) | 0;
          aluResult = res;
          flags.N = res < 0;
          flags.Z = res === 0;
          flags.C = (a >>> 0) >= (b >>> 0);
          flags.V = ((a ^ b) & (a ^ res)) < 0;
          break;
        }
        case 'LSL':
          shiftedVal = rd1 << (rd2 & 0x1f);
          srcB = shiftedVal;
          aluResult = shiftedVal;
          break;
        case 'LSR':
          shiftedVal = (rd1 >>> (rd2 & 0x1f)) | 0;
          srcB = shiftedVal;
          aluResult = shiftedVal;
          break;
        case 'ASR':
          shiftedVal = rd1 >> (rd2 & 0x1f);
          srcB = shiftedVal;
          aluResult = shiftedVal;
          break;
        case 'ADDI':
          aluResult = (rd1 + imm) | 0;
          break;
        case 'SUBI':
          aluResult = (rd1 - imm) | 0;
          break;
        case 'RSBI':
          aluResult = (imm - rd1) | 0;
          break;
        case 'ANDI':
          aluResult = rd1 & imm;
          break;
        case 'ORRI':
          aluResult = rd1 | imm;
          break;
        case 'EORI':
          aluResult = rd1 ^ imm;
          break;
        case 'MOVI':
          aluResult = imm | 0;
          break;
        case 'MVNI':
          aluResult = ~imm;
          break;
        case 'CMPI': {
          const a = rd1 | 0;
          const b = imm | 0;
          const res = (a - b) | 0;
          aluResult = res;
          flags.N = res < 0;
          flags.Z = res === 0;
          flags.C = (a >>> 0) >= (b >>> 0);
          flags.V = ((a ^ b) & (a ^ res)) < 0;
          break;
        }
        case 'LSLI':
          shiftedVal = rd1 << (imm & 0x1f);
          srcB = shiftedVal;
          aluResult = shiftedVal;
          break;
        case 'LSRI':
          shiftedVal = (rd1 >>> (imm & 0x1f)) | 0;
          srcB = shiftedVal;
          aluResult = shiftedVal;
          break;
        case 'ASRI':
          shiftedVal = rd1 >> (imm & 0x1f);
          srcB = shiftedVal;
          aluResult = shiftedVal;
          break;
        case 'LDR':
        case 'STR':
          aluResult = (rd1 + imm) | 0;
          break;
      }
    }

    let readData = 0;
    let changedRamAddr: number | null = null;
    if (isL) {
      if (aluResult % 4 !== 0) {
        error = `Acceso desalineado en LDR a la dirección ${aluResult}.`;
      } else {
        readData = (ram.get(aluResult) ?? 0) | 0;
      }
    } else if (isS) {
      if (aluResult % 4 !== 0) {
        error = `Acceso desalineado en STR a la dirección ${aluResult}.`;
      } else {
        ram.set(aluResult, rd2 | 0);
        changedRamAddr = aluResult;
      }
    }

    const writeBackData = memToReg === 1 ? readData : aluResult;
    let changedReg: number | null = null;
    if (regWrite === 1 && !error) {
      registers[rd] = writeBackData | 0;
      changedReg = rd;
    }

    const nextPc = takeBranch ? branchTarget : pcPlus4;
    registers[15] = nextPc;

    const isHalt = isB && cond === ARM_COND.AL && imm === -2;

    const activeBlocks: ArmBlockId[] = ['PC', 'PC4', 'IMEM', 'CTRL', 'PCSRC'];
    if (!isB) {
      activeBlocks.push('REGFILE', 'ALUSRC', 'ALU');
    }
    if (isS) {
      activeBlocks.push('REGSRC1', 'DMEM', 'EXT');
    }
    if (isL) {
      activeBlocks.push('DMEM', 'MEMTOREG', 'EXT');
    }
    if (isI && !isShiftImm) {
      activeBlocks.push('EXT');
    }
    if (useShifterFlag === 1) {
      activeBlocks.push('SHIFTER');
    }
    if (regWrite === 1) {
      activeBlocks.push('MEMTOREG');
    }
    if (isCmp) {
      activeBlocks.push('CPSR');
    }
    if (isB) {
      activeBlocks.push('PC8', 'EXT', 'BR_ADD', 'CPSR', 'COND');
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
      pcPlus8,
      word: w,
      hex: toHex32(w),
      mnemonic: decoded.mnemonic,
      tipo: decoded.tipo,
      asmText: line.asmText,
      cLine: line.cLine,
      comment: line.comment,
      cond,
      condName,
      rn,
      rd,
      rm,
      rs,
      imm,
      control,
      ra1,
      ra2,
      rd1,
      rd2,
      extImm,
      shiftedVal,
      srcB,
      aluResult,
      flagsBefore,
      flagsAfter: { ...flags },
      condMet,
      takeBranch,
      branchTarget,
      nextPc,
      readData,
      writeBackData,
      activeBlocks,
      useImmPath: aluSrc === 1 && useShifterFlag === 0,
      useShifter: useShifterFlag === 1,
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

export { formatArmReg };
