-- Archived products, branches and suppliers can be brought back.
ALTER TYPE "ActivityAction" ADD VALUE 'PRODUCT_RESTORED';
ALTER TYPE "ActivityAction" ADD VALUE 'BRANCH_RESTORED';
ALTER TYPE "ActivityAction" ADD VALUE 'SUPPLIER_RESTORED';
