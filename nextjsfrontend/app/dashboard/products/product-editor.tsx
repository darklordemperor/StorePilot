import { EmptyState, Field, Section } from "@/components/dashboard-ui";
import { SearchPicker } from "@/components/search-picker";
import { RequestErrorNotice } from "@/components/request-error-notice";
import { ProductPriceHistoryBox } from "./product-tools";
import type { useProductsModel } from "./use-products-model";

type Props = ReturnType<typeof useProductsModel>["productEditor"];

const pickerClass =
  "mt-2 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground shadow-ui-field";

export function ProductEditor(props: Props) {
  const {
    t,
    lookups,
    categories,
    canEdit,
    editing,
    actionError,
    isSaving,
    success,
    priceChangeReason,
    setPriceChangeReason,
    form,
    storeId,
    isBusy,
    hasChanges,
    changeField,
    cancelEditing,
    saveProduct,
  } = props;
  return (
    <>
      {canEdit ? (
        <Section title={t(editing ? "editProduct" : "productDetails")}>
          <form onSubmit={saveProduct} className="space-y-4">
            <fieldset disabled={isBusy} className="min-w-0 space-y-4">
              <ProductDetailsFields {...props} />
              <ProductRelations {...props} />
              {editing ? (
                <Field
                  label={t("priceChangeReason")}
                  placeholder="Supplier cost / seasonal promo"
                  value={priceChangeReason}
                  onChange={(event) => setPriceChangeReason(event.target.value)}
                />
              ) : null}
              <label className="block text-sm font-semibold">
                {t("category")}
                <select
                  value={form.categoryId}
                  onChange={(e) => changeField("categoryId", e.target.value)}
                  className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-3 text-sm text-foreground"
                >
                  <option value="">—</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
            <RequestErrorNotice error={actionError || lookups.error} />
            {success ? (
              <p role="status" className="rounded-md bg-success-surface px-3 py-2 text-sm font-medium text-success">
                {t(success)}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={isBusy || (editing ? !hasChanges : !storeId)}
                className="ui-primary-depth h-10 flex-1 rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground transition enabled:hover:bg-primary-hover disabled:opacity-60"
              >
                {t(isSaving ? "loading" : editing ? "saveChanges" : "saveProduct")}
              </button>
              {editing ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={cancelEditing}
                  className="h-10 rounded-md border border-ui-border bg-surface px-3 text-sm font-semibold text-foreground-secondary shadow-ui-control enabled:hover:bg-surface-muted disabled:opacity-60"
                >
                  {t("cancel")}
                </button>
              ) : null}
            </div>
          </form>
          {editing ? <ProductPriceHistoryBox productId={editing.productId} /> : null}
        </Section>
      ) : (
        <Section title={t("productDetails")}>
          <EmptyState title={t("readOnly")} description={t("forbiddenDescription")} />
        </Section>
      )}
    </>
  );
}

function ProductDetailsFields({
  t,
  suppliers,
  editing,
  imageFile,
  imageFileError,
  imageInput,
  productName,
  form,
  clearImageFile,
  pickImageFile,
  changeField,
}: Props) {
  return (
    <>
      <label className="block text-sm font-semibold text-foreground-secondary">
        {t("name")}
        <input
          ref={productName}
          required
          value={form.name}
          onChange={(event) => changeField("name", event.target.value)}
          placeholder="Specialty Dark Roast"
          className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
        />
      </label>
      <label className="block text-sm font-semibold text-foreground-secondary">
        {t("sku")}
        <input
          value={form.sku}
          onChange={(event) => changeField("sku", event.target.value)}
          placeholder="COF-DR-01"
          className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
        />
      </label>
      <label className="block text-sm font-semibold text-foreground-secondary">
        {t("barcode")}
        <input
          value={form.barcode}
          onChange={(event) => changeField("barcode", event.target.value)}
          placeholder="8851234567890"
          className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
        />
      </label>
      <label className="block text-sm font-semibold text-foreground-secondary">
        {t("productImageUrl")}
        <input
          value={form.imageUrl}
          onChange={(event) => changeField("imageUrl", event.target.value)}
          placeholder="https://..."
          className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
        />
      </label>
      <div className="space-y-2">
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("productImageUpload")}
          <input
            ref={imageInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => pickImageFile(event.target.files?.[0])}
            className="mt-2 block w-full rounded-md border border-dashed border-control-border bg-surface p-2 text-xs text-foreground file:mr-2 file:rounded file:border-0 file:bg-surface-muted file:px-2.5 file:py-1 file:text-xs file:font-semibold"
          />
        </label>
        {imageFile ? (
          <div className="flex items-center gap-2 rounded-md border border-ui-border bg-surface-muted/60 p-2 text-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageFile.dataUrl} alt={imageFile.name} className="h-9 w-9 rounded object-cover" />
            <span className="min-w-0 flex-1 truncate font-medium text-foreground">{imageFile.name}</span>
            <button type="button" onClick={clearImageFile} className="font-semibold text-danger hover:underline">
              {t("cancel")}
            </button>
          </div>
        ) : null}
        {imageFileError ? <p className="text-xs font-medium text-danger">{imageFileError}</p> : null}
      </div>
      <label className="block text-sm font-semibold text-foreground-secondary">
        {t("preferredSupplier")}
        <select
          value={form.preferredSupplierId}
          onChange={(event) => changeField("preferredSupplierId", event.target.value)}
          className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field px-3 text-sm text-foreground"
        >
          <option value="">—</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.leadTimeDays ?? 3}d)
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm font-semibold text-foreground-secondary">
        {t("price")}
        <input
          required
          type="number"
          step="0.01"
          min="0"
          value={form.price}
          onChange={(event) => changeField("price", event.target.value)}
          placeholder="14.50"
          className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
        />
      </label>
      <label className="block text-sm font-semibold text-foreground-secondary">
        {t("cost")}
        <input
          required={editing !== null}
          type="number"
          step="0.01"
          min="0"
          value={form.cost}
          onChange={(event) => changeField("cost", event.target.value)}
          placeholder="8.00"
          className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("variantSize")}
          <input
            value={form.variantSize}
            onChange={(event) => changeField("variantSize", event.target.value)}
            placeholder="M / L"
            className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
          />
        </label>
        <label className="block text-sm font-semibold text-foreground-secondary">
          {t("variantColor")}
          <input
            value={form.variantColor}
            onChange={(event) => changeField("variantColor", event.target.value)}
            placeholder="Black"
            className="mt-2 h-10 w-full rounded-md border border-control-border bg-surface shadow-ui-field placeholder:text-foreground-muted px-3 text-sm text-foreground"
          />
        </label>
      </div>
    </>
  );
}

function ProductRelations({ t, loadParents, loadComponents, editing, form, changeField }: Props) {
  return (
    <>
      {!editing ? (
        <>
          <SearchPicker
            label={t("parentProduct")}
            selected={form.parentProduct}
            placeholder={t("noParentProduct")}
            noneLabel={t("noParentProduct")}
            describe={(product) => product.sku}
            load={loadParents}
            onPick={(product) => changeField("parentProduct", product)}
            className={pickerClass}
          />
          <label className="flex items-center gap-2 text-sm font-semibold text-foreground-secondary">
            <input
              type="checkbox"
              checked={form.isBundle}
              onChange={(event) => changeField("isBundle", event.target.checked)}
              className="h-4 w-4 rounded border-control-border"
            />
            {t("bundleKitToggle")}
          </label>
          {form.isBundle ? (
            <div className="space-y-2">
              {form.bundleComponents.map((row, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_72px_auto] items-end gap-2">
                  <SearchPicker
                    label={`${t("bundleComponent")} #${idx + 1}`}
                    selected={row.product}
                    placeholder={t("selectProduct")}
                    disabledIds={new Set(form.bundleComponents.flatMap(({ product }) => (product ? [product.id] : [])))}
                    describe={(product) => product.sku}
                    load={loadComponents}
                    onPick={(product) =>
                      changeField(
                        "bundleComponents",
                        form.bundleComponents.map((item, i) => (i === idx ? { ...item, product } : item)),
                      )
                    }
                    className={pickerClass}
                  />
                  <label className="block text-xs font-semibold text-foreground-secondary">
                    {t("quantity")}
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={row.quantity}
                      onChange={(event) =>
                        changeField(
                          "bundleComponents",
                          form.bundleComponents.map((item, i) =>
                            i === idx ? { ...item, quantity: event.target.value } : item,
                          ),
                        )
                      }
                      className="mt-1 h-10 w-full rounded-md border border-control-border bg-surface px-2 text-xs text-foreground"
                    />
                  </label>
                  {form.bundleComponents.length > 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        changeField(
                          "bundleComponents",
                          form.bundleComponents.filter((_, i) => i !== idx),
                        )
                      }
                      className="h-10 px-2 text-xs font-semibold text-danger"
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  changeField("bundleComponents", [...form.bundleComponents, { product: null, quantity: "1" }])
                }
                className="text-xs font-semibold text-primary hover:underline"
              >
                + {t("addOrderItem")}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  );
}
