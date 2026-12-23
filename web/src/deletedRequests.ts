// 이번 접속에서 삭제한 요청서 (색인 반영 전 숨김용)
const deletedIds = new Set<string>();

export const markDeleted = (id: string) => deletedIds.add(id);
export const isDeleted = (id: string) => deletedIds.has(id);
