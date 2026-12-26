import { IsArray, ArrayNotEmpty, IsUUID, IsInt, Min } from 'class-validator';

export class DeleteItemsDTO {
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  cartIds!: string[];
}

export class AddToCartDTO {
  @IsInt()
  @Min(1)
  quantity!: number;

  // 옵션 없는 상품은 빈 배열
  @IsArray()
  @IsUUID('4', { each: true })
  optionItemIds!: string[];
}
