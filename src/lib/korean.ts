/** 받침 유무로 '과/와' — 채널명이 바뀌어도 문장이 어색하지 않게 ("쿠팡과", "G마켓과", "옥션과", "티몬과") */
export function withGwa(name: string): string {
  const last = name.charCodeAt(name.length - 1);
  const isHangul = last >= 0xac00 && last <= 0xd7a3;
  const hasFinal = isHangul ? (last - 0xac00) % 28 !== 0 : false;
  return `${name}${hasFinal ? '과' : '와'}`;
}
