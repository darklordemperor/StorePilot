import { listWindow } from './pagination-query.dto';

it('keeps cursor, offset and page precedence across bounded and legacy lists', () => {
  expect(listWindow()).toEqual({ take: undefined, skip: undefined });
  expect(listWindow({ page: 2 })).toEqual({ take: 50, skip: 50 });
  expect(listWindow({ page: 2 }, 30)).toEqual({ take: 30, skip: 30 });
  expect(listWindow({ page: 3, offset: 0 }, 50).skip).toBe(0);
  expect(listWindow({ cursor: 'last', page: 4, offset: 30 }, 50)).toEqual({
    cursor: { id: 'last' },
    take: 50,
    skip: 1,
  });
});
