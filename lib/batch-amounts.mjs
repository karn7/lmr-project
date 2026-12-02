export function distributeBatchAmounts(total, count) {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('จำนวนบิลต้องอยู่ระหว่าง 1–100 บิล');
  if (!Number.isSafeInteger(total) || total % 1000 !== 0) throw new Error('ยอดรวมต้องเป็นจำนวนเต็มพัน เช่น 190,000');
  if (total < count * 15000 || total > count * 23000) {
    throw new Error(`สำหรับ ${count} บิล ยอดรวมต้องอยู่ระหว่าง ${(count * 15000).toLocaleString('th-TH')}–${(count * 23000).toLocaleString('th-TH')}`);
  }
  let remaining = total / 1000;
  const amounts = Array.from({ length: count }, (_, index) => {
    const left = count - index - 1;
    const min = Math.max(15, remaining - left * 23);
    const max = Math.min(23, remaining - left * 15);
    const amount = min + Math.floor(Math.random() * (max - min + 1));
    remaining -= amount;
    return amount * 1000;
  });
  for (let index = amounts.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [amounts[index], amounts[other]] = [amounts[other], amounts[index]];
  }
  return amounts;
}
