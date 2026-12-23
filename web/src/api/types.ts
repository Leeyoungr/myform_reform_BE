export type SearchType = 'ITEM' | 'REQUEST' | 'PROPOSAL';

// 검색 결과
export interface SearchResult {
  id: string;
  type: SearchType;
  title: string | null;
  content: string | null;
  imageUrl: string | null;
  authorName: string;
  createdAt: string | null;
  avgStar: number;
  reviewCount: number;
  isLiked: boolean;
  price?: number; // 상품·제안서
  minPrice?: number; // 요청서
  maxPrice?: number; // 요청서
}

// 검색 응답 DTO
export interface SearchPage {
  results: SearchResult[];
  nextCursor: string | null;
  hasNextPage: boolean;
  totalCount: number;
}

// 요청서 상세 DTO
export interface RequestDetail {
  reformRequestId: string;
  isOwner: boolean;
  title: string;
  content: string;
  minBudget: number;
  maxBudget: number;
  dueDate: string | null;
  nickname: string;
  profile: string;
  category: { major: string | null; sub: string | null };
  images: { photo: string; photo_order: number }[];
  isCompleted?: boolean;
}

// 공통 응답 형식
export type ApiResponse<T> =
  | { resultType: 'SUCCESS'; error: null; success: T }
  | {
      resultType: 'FAIL';
      error: { errorCode?: string; reason?: string | null; data?: unknown };
      success: null;
    };
