/** 可以直接顯示給使用者的錯誤；tip 是建議的處理方式。 */
export class UserError extends Error {
  constructor(message: string, public tip = "") {
    super(message);
  }
}
