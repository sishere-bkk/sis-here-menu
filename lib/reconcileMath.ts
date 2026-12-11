export type FeeOrderInput = {
  id: number;
  total_amount: number | null;
};

export type FeeAllocation = {
  id: number;
  fee: number;
};

/**
 * กระจายค่าคอมมิชชั่นรวม (max(0, keyedTotal - actualReceived)) ลงแต่ละออเดอร์ตามสัดส่วนยอดที่คีย์ไว้
 * โดยออเดอร์สุดท้ายรับเศษส่วนต่างที่เหลือ เพื่อให้ผลรวม fee เท่ากับ totalFee เป๊ะ
 */
export function distributeFees(
  orders: FeeOrderInput[],
  actualReceived: number
): { keyedTotal: number; totalFee: number; updates: FeeAllocation[] } {
  const keyedTotal = orders.reduce((sum, o) => sum + Number(o.total_amount ?? 0), 0);
  const totalFee = Math.max(0, keyedTotal - Number(actualReceived));

  let assignedSoFar = 0;
  const updates: FeeAllocation[] = orders.map((o, idx) => {
    const isLast = idx === orders.length - 1;
    const share = keyedTotal > 0 ? Number(o.total_amount ?? 0) / keyedTotal : 0;
    const fee = isLast ? totalFee - assignedSoFar : Math.round(totalFee * share);
    assignedSoFar += fee;
    return { id: o.id, fee };
  });

  return { keyedTotal, totalFee, updates };
}
