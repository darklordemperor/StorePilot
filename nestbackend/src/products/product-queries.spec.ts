import { productListQuery } from './product-queries';

describe('Product list query', () => {
  it('uses a scoped cursor and offers only eligible current parents', () => {
    const query = productListQuery({
      storeId: 'store',
      view: 'current',
      usableAs: 'parent',
      cursor: 'last-id',
      offset: 60,
    });
    expect(query).toMatchObject({
      take: 50,
      cursor: { id: 'last-id' },
      skip: 1,
      where: {
        storeId: 'store',
        archivedAt: null,
        isBundle: false,
        parentProductId: null,
      },
    });
  });

  it('keeps archived variants available when filtering components', () => {
    const query = productListQuery({
      view: 'archived',
      usableAs: 'component',
      categoryId: 'category',
      search: '   ',
    });
    expect(query.where.archivedAt).toEqual({ not: null });
    expect(query.where.isBundle).toBe(false);
    expect(query.where.parentProductId).toBeUndefined();
    expect(query.where.categoryId).toBe('category');
    expect(query.where.OR).toBeUndefined();
  });
});
