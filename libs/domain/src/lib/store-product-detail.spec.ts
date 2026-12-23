import { shareBranchStock } from './store-product-detail';

describe('shareBranchStock', () => {
  it('gives every branch its own stock when nothing caps the total', () => {
    expect(shareBranchStock(16, [10, 0, 6])).toEqual([10, 0, 6]);
  });

  it('never adds up to more than the capped total, sharing it one unit at a time', () => {
    expect(shareBranchStock(5, [10, 1, 6])).toEqual([2, 1, 2]);
    expect(shareBranchStock(2, [10, 4, 6])).toEqual([1, 1, 0]);
    expect(shareBranchStock(0, [10, 4])).toEqual([0, 0]);
  });

  it('stops at what the branches hold', () => {
    expect(shareBranchStock(20, [1, 2])).toEqual([1, 2]);
    expect(shareBranchStock(3, [])).toEqual([]);
  });

  it('keeps large stocks exact', () => {
    expect(shareBranchStock(100_000, [99_000, 5000]).reduce((a, b) => a + b, 0)).toBe(100_000);
  });
});
