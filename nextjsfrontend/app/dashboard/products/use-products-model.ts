import { createSubmissionGate, createDraftScope } from "@/lib/form-lifecycle";
import { FormEvent, useCallback, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { api, ApiError } from "@/lib/api";
import type { Branch, Category, Product, Store, Supplier } from "@/lib/api";
import { useStoreContext } from "@/components/store-context-provider";
import { downloadCsv } from "@/lib/csv";
import { focusFormField } from "@/lib/focus-form-field";
import { canDeleteOwnerOnly, canManage } from "@/lib/roles";
import { clearResourceCache, useApiResource } from "@/lib/use-api-resource";
import { usePagedList } from "@/lib/use-paged-list";

import { emptyForm, productChanges, type ProductForm } from "./product-form";

type ProductLookups = {
  stores: Store[];
  branches: Branch[];
  suppliers: Supplier[];
  categories: Category[];
};
type ListPage = { limit: number; offset: number };

const maxImageBytes = 2 * 1024 * 1024;
const allowedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export function useProductsModel() {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const { activeStoreId, defaultBranchId } = useStoreContext();
  const loadLookups = useCallback(
    async (token: string): Promise<ProductLookups> => {
      const [stores, branches, suppliers, categories] = await Promise.all([
        api.stores(token),
        api.branches(token),
        api.suppliers(token, activeStoreId ? { storeId: activeStoreId } : undefined),
        api.categories(token),
      ]);
      return { stores, branches, suppliers, categories };
    },
    [activeStoreId],
  );
  const lookups = useApiResource(loadLookups);
  const [query, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const filter = useMemo(
    () => ({ storeId: activeStoreId || undefined, search: query, categoryId: categoryFilter || undefined }),
    [activeStoreId, categoryFilter, query],
  );
  const loadCurrent = useCallback(
    (token: string, { limit, offset }: ListPage) =>
      api.products(token, { ...filter, view: "current", limit: limit + 1, offset }),
    [filter],
  );
  const loadArchived = useCallback(
    (token: string, { limit, offset }: ListPage) =>
      api.products(token, { ...filter, view: "archived", limit: limit + 1, offset }),
    [filter],
  );
  const current = usePagedList(loadCurrent);
  const archived = usePagedList(loadArchived, { pageSize: 10 });
  const products = current.items;
  const loadPicks = useCallback(
    async (
      token: string,
      usableAs: "parent" | "component",
      { search, limit }: { search: string; limit: number },
    ) => {
      const items = await api.products(token, {
        storeId: activeStoreId || undefined,
        search,
        limit,
        usableAs,
        view: "current",
      });
      return { items, hasMore: items.length === limit };
    },
    [activeStoreId],
  );
  const loadParents = useCallback(
    (token: string, page: { search: string; limit: number }) => loadPicks(token, "parent", page),
    [loadPicks],
  );
  const loadComponents = useCallback(
    (token: string, page: { search: string; limit: number }) => loadPicks(token, "component", page),
    [loadPicks],
  );
  const [newCategoryName, setNewCategoryName] = useState("");
  const [renamedCategoryId, setRenamedCategoryId] = useState<string | null>(null);
  const categories = (lookups.data?.categories ?? []).filter(
    (cat) => !activeStoreId || !cat.storeId || cat.storeId === activeStoreId,
  );
  const stores = lookups.data?.stores ?? [];
  const branches = lookups.data?.branches ?? [];
  const suppliers = (lookups.data?.suppliers ?? []).filter((supplier) => !supplier.archivedAt);
  const canEdit = canManage(auth?.user.role);
  const canArchive = canDeleteOwnerOnly(auth?.user.role);
  const [createForm, setCreateForm] = useState(emptyForm);
  const [editing, setEditing] = useState<{ productId: string; original: ProductForm; form: ProductForm } | null>(
    null,
  );
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [labels, setLabels] = useState<Product[] | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [success, setSuccess] = useState<"productAdded" | "productUpdated" | null>(null);
  const [imageFile, setImageFile] = useState<{ name: string; dataUrl: string } | null>(null);
  const [imageFileError, setImageFileError] = useState("");
  const [priceChangeReason, setPriceChangeReason] = useState("");
  const imageInput = useRef<HTMLInputElement>(null);
  const productName = useRef<HTMLInputElement>(null);
  const categoryName = useRef<HTMLInputElement>(null);
  const form = editing?.form ?? createForm;
  const storeId = activeStoreId || stores[0]?.id;
  const isBusy = isSaving || isArchiving;
  const changes = editing ? productChanges(form, editing.original, priceChangeReason) : null;
  const hasFieldChanges = changes !== null && Object.values(changes).some((value) => value !== undefined);
  const hasChanges = hasFieldChanges || imageFile !== null;

  const [images] = useState(createDraftScope);
  function clearImageFile() {
    images.reset();
    setImageFile(null);
    setImageFileError("");
    if (imageInput.current) imageInput.current.value = "";
  }

  function pickImageFile(file: File | undefined) {
    setImageFileError("");
    images.reset();
    setImageFile(null);
    if (!file) return;
    const current = images.capture();
    if (!allowedImageTypes.has(file.type)) return setImageFileError(t("productImageInvalidType"));
    if (file.size > maxImageBytes) return setImageFileError(t("productImageTooLarge"));
    const reader = new FileReader();
    reader.onload = () => current() && setImageFile({ name: file.name, dataUrl: String(reader.result) });
    reader.onerror = () => current() && setImageFileError(t("requestFailed"));
    reader.readAsDataURL(file);
  }

  function changeField<K extends keyof ProductForm>(field: K, value: ProductForm[K]) {
    if (editing) {
      setEditing((current) => current && { ...current, form: { ...current.form, [field]: value } });
    } else {
      setCreateForm((current) => ({ ...current, [field]: value }));
    }
  }

  function startEditing(product: Product) {
    if (isBusy || (editing && editing.productId !== product.id)) return;
    if (!editing) {
      const attrs = product.variantAttributes ?? {};
      const values: ProductForm = {
        name: product.name,
        sku: product.sku,
        barcode: product.barcode ?? "",
        imageUrl: product.imageUrl ?? "",
        preferredSupplierId: product.preferredSupplierId ?? "",
        categoryId: product.categoryId ?? "",
        price: Number(product.price).toFixed(2),
        cost: Number(product.cost).toFixed(2),
        parentProduct: null,
        variantSize: attrs.size ?? "",
        variantColor: attrs.color ?? "",
        isBundle: Boolean(product.isBundle),
        bundleComponents: emptyForm.bundleComponents,
      };
      setSuccess(null);
      setActionError("");
      setEditing({ productId: product.id, original: values, form: values });
      setPriceChangeReason("");
      clearImageFile();
    }
    focusFormField(productName.current);
  }

  function cancelEditing() {
    setEditing(null);
    clearImageFile();
    setActionError("");
    focusFormField(productName.current);
  }

  function reload() {
    lookups.reload();
    current.reload();
    archived.reload();
  }

  /** Files and labels need every match, not only the page on screen. */
  async function withEveryMatch(onLoaded: (matches: Product[]) => void) {
    if (!auth?.accessToken || isExporting) return;
    setActionError("");
    setIsExporting(true);
    try {
      const matches: Product[] = [];
      const limit = 100;
      let cursor: string | undefined;
      for (;;) {
        const page: Product[] = await api.products(auth.accessToken, {
          ...filter,
          view: "current",
          limit,
          cursor,
        });
        matches.push(...page);
        if (page.length < limit) break;
        cursor = page[page.length - 1].id;
      }
      onLoaded(matches);
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsExporting(false);
    }
  }

  function exportProducts(matches: Product[]) {
    downloadCsv("storepilot-products.csv", [
      ["SKU", "Barcode", "Name", "Price", "Cost", "Stock", "Status"],
      ...matches.map((product) => [
        product.sku,
        product.barcode ?? "",
        product.name,
        product.price,
        product.cost ?? "",
        product.stock ?? 0,
        product.isActive ? "ACTIVE" : "INACTIVE",
      ]),
    ]);
  }

  const [submission] = useState(createSubmissionGate);
  async function saveProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusy || (editing && !hasChanges)) return;
    setSuccess(null);
    if (!auth?.accessToken || (!editing && !storeId)) {
      setActionError(t("requestFailed"));
      return;
    }

    if (!submission.enter()) return;
    setActionError("");
    setIsSaving(true);

    try {
      if (editing && changes) {
        if (hasFieldChanges) await api.updateProduct(auth.accessToken, editing.productId, changes);
        if (imageFile) await api.uploadProductImage(auth.accessToken, editing.productId, imageFile.dataUrl);
        clearImageFile();
        setEditing(null);
        setSuccess("productUpdated");
      } else if (storeId) {
        const variantAttributes: Record<string, string> = {};
        if (form.variantSize.trim()) variantAttributes.size = form.variantSize.trim();
        if (form.variantColor.trim()) variantAttributes.color = form.variantColor.trim();
        const created = await api.createProduct(auth.accessToken, {
          name: form.name,
          sku: form.sku,
          barcode: form.barcode.trim() || undefined,
          imageUrl: form.imageUrl.trim() || undefined,
          preferredSupplierId: form.preferredSupplierId || undefined,
          categoryId: form.categoryId || undefined,
          price: Number(form.price),
          cost: form.cost ? Number(form.cost) : undefined,
          storeId,
          isActive: true,
          parentProductId: form.parentProduct?.id,
          variantAttributes: Object.keys(variantAttributes).length ? variantAttributes : undefined,
          isBundle: form.isBundle || undefined,
          bundleComponents: form.isBundle
            ? form.bundleComponents.flatMap(({ product, quantity }) =>
                product ? [{ componentProductId: product.id, quantity: Math.max(1, Number(quantity) || 1) }] : [],
              )
            : undefined,
        });
        if (imageFile) {
          // A retry after upload failure must update the row already created.
          setEditing({ productId: created.id, original: form, form });
          setCreateForm(emptyForm);
          reload();
          await api.uploadProductImage(auth.accessToken, created.id, imageFile.dataUrl);
          setEditing(null);
        }
        clearImageFile();
        setCreateForm(emptyForm);
        setSuccess("productAdded");
      }
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      submission.release();
      setIsSaving(false);
    }
  }

  async function setArchived(id: string, isArchived: boolean) {
    if (!auth?.accessToken || isBusy || editing) return;
    setSuccess(null);
    setActionError("");
    setIsArchiving(true);
    try {
      await (isArchived ? api.archiveProduct : api.restoreProduct)(auth.accessToken, id);
      clearResourceCache();
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    } finally {
      setIsArchiving(false);
    }
  }

  return {
    auth,
    t,
    defaultBranchId,
    products,
    categories,
    branches,
    canEdit,
    editing,
    labels,
    setLabels,
    isExporting,
    productName,
    storeId,
    isBusy,
    reload,
    withEveryMatch,
    exportProducts,
    productCatalog: {
      auth,
      t,
      query,
      setSearch,
      categoryFilter,
      setCategoryFilter,
      current,
      products,
      newCategoryName,
      setNewCategoryName,
      renamedCategoryId,
      setRenamedCategoryId,
      categories,
      canEdit,
      canArchive,
      editing,
      setActionError,
      categoryName,
      storeId,
      isBusy,
      startEditing,
      reload,
      setArchived,
    },
    productEditor: {
      t,
      lookups,
      loadParents,
      loadComponents,
      categories,
      suppliers,
      canEdit,
      editing,
      actionError,
      isSaving,
      success,
      imageFile,
      imageFileError,
      priceChangeReason,
      setPriceChangeReason,
      imageInput,
      productName,
      form,
      storeId,
      isBusy,
      hasChanges,
      clearImageFile,
      pickImageFile,
      changeField,
      cancelEditing,
      saveProduct,
    },
    productLabels: { t, labels },
    archivedProducts: { t, query, archived, canArchive, editing, isBusy, setArchived },
  };
}
