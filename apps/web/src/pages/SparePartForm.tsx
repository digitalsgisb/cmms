import { FormEvent, useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import type { SparePart } from "@sugi-cmms/shared";

export const movementOptions = [
  "1.FAST MOVING(< MONTHLY)",
  "2.SLOW MOVING(>3 MONTH)",
  "3.VERY SLOW MOVING(>12 MONTH)",
  "4.NOT MOVING ITEM(>24 MONTH)"
];

const movementNames = ["Fast (used monthly)", "Slow (over 3 months)", "Very slow (over 12 months)", "Not moving (over 24 months)"];

export type PartFormValues = {
  itemNo: string;
  description: string;
  category: string;
  uom: string;
  openingStock: string;
  minStock: string;
  maxStock: string;
  price: string;
  partRank: string;
  stockRank: string;
  supplier: string;
  leadTime: string;
  active: boolean;
};

export type PartFormRequest =
  | { mode: "create"; category: string; values?: PartFormValues; error?: string }
  | { mode: "edit"; part: SparePart; values?: PartFormValues; error?: string };

export function valuesFromPart(part: SparePart): PartFormValues {
  return {
    itemNo: part.itemNo,
    description: part.searchName || part.description,
    category: part.category,
    uom: part.uom,
    openingStock: "0",
    minStock: String(part.minStock || 0),
    maxStock: String(part.maxStock || 0),
    price: String(part.price || 0),
    partRank: (part.partRank || "").trim().toUpperCase(),
    stockRank: movementOptions.includes(part.stockRank) ? part.stockRank : "",
    supplier: part.supplier || part.supplier1 || "",
    leadTime: part.leadTime,
    active: part.active
  };
}

function blankValues(category: string): PartFormValues {
  return {
    itemNo: "",
    description: "",
    category,
    uom: "Pcs",
    openingStock: "0",
    minStock: "0",
    maxStock: "0",
    price: "0",
    partRank: "",
    stockRank: "",
    supplier: "",
    leadTime: "",
    active: true
  };
}

function validate(values: PartFormValues, mode: "create" | "edit", existingItemNos: Set<string>) {
  const errors: Partial<Record<keyof PartFormValues, string>> = {};
  const itemNo = values.itemNo.trim().toUpperCase();
  if (mode === "create") {
    if (!itemNo) errors.itemNo = "Enter the item number from the label.";
    else if (!/^[A-Z0-9][A-Z0-9._\-/]*$/.test(itemNo)) errors.itemNo = "Use letters, numbers, dots, dashes or slashes.";
    else if (existingItemNos.has(itemNo)) errors.itemNo = "This item number is already in the store.";
  }
  if (!values.description.trim()) errors.description = "Enter the part name.";
  if (!values.category.trim()) errors.category = "Choose or type a category.";
  (["openingStock", "minStock", "maxStock", "price"] as const).forEach((key) => {
    const value = Number(values[key] || 0);
    if (!Number.isFinite(value) || value < 0) errors[key] = "Must be zero or more.";
  });
  const min = Number(values.minStock || 0);
  const max = Number(values.maxStock || 0);
  if (!errors.maxStock && max > 0 && max < min) errors.maxStock = "Can't be lower than the minimum.";
  return errors;
}

export function SparePartForm({
  request,
  categories,
  suppliers,
  existingItemNos,
  onSubmit,
  onClose
}: {
  request: PartFormRequest;
  categories: string[];
  suppliers: string[];
  existingItemNos: Set<string>;
  onSubmit: (values: PartFormValues) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const id = useId();
  const [values, setValues] = useState<PartFormValues>(() =>
    request.values ?? (request.mode === "edit" ? valuesFromPart(request.part) : blankValues(request.category))
  );
  const [showErrors, setShowErrors] = useState(Boolean(request.error));
  const errors = validate(values, request.mode, existingItemNos);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  function set<K extends keyof PartFormValues>(key: K, value: PartFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      const first = dialogRef.current?.querySelector<HTMLElement>("[aria-invalid='true']");
      first?.focus();
      return;
    }
    onSubmit({ ...values, itemNo: values.itemNo.trim().toUpperCase(), category: values.category.trim().toUpperCase() });
  }

  const fieldError = (key: keyof PartFormValues) => (showErrors ? errors[key] : undefined);
  const field = (key: keyof PartFormValues) => ({
    id: `${id}-${key}`,
    "aria-invalid": fieldError(key) ? true : undefined,
    "aria-describedby": fieldError(key) ? `${id}-${key}-error` : undefined
  });
  const errorText = (key: keyof PartFormValues) =>
    fieldError(key) ? <small className="part-form-error" id={`${id}-${key}-error`}>{fieldError(key)}</small> : null;
  const editing = request.mode === "edit";

  return (
    <dialog
      ref={dialogRef}
      className="part-form-dialog"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <form onSubmit={submit} noValidate>
        <header>
          <div>
            <h2 id={`${id}-title`}>{editing ? "Edit part details" : values.category.trim() ? `Add a part to ${values.category.trim().toUpperCase()}` : "Add a part"}</h2>
            <p>{editing ? `${request.part.itemNo}. Stock changes go through Adjustment, not this form.` : "It appears in the store straight away and gets its own QR label."}</p>
          </div>
          <button type="button" className="part-form-close" onClick={onClose}>
            <X size={20} aria-hidden="true" />
            <span className="sr-only">Close</span>
          </button>
        </header>

        {request.error ? <p className="error-line" role="alert">{request.error}</p> : null}

        <div className="part-form-grid">
          {!editing ? (
            <label className="span-2" htmlFor={`${id}-itemNo`}>
              <span>Item number</span>
              <input {...field("itemNo")} value={values.itemNo} onChange={(event) => set("itemNo", event.target.value)} placeholder="S-ME-CN-WJET-CA19" autoComplete="off" autoFocus />
              {errorText("itemNo")}
            </label>
          ) : null}
          <label className="span-2" htmlFor={`${id}-description`}>
            <span>Part name</span>
            <input {...field("description")} value={values.description} onChange={(event) => set("description", event.target.value)} placeholder="Bearing 6204-2Z" autoFocus={editing} />
            {errorText("description")}
          </label>
          <label htmlFor={`${id}-category`}>
            <span>Category</span>
            <input {...field("category")} list={`${id}-categories`} value={values.category} onChange={(event) => set("category", event.target.value)} placeholder="BEARING" />
            <datalist id={`${id}-categories`}>{categories.map((name) => <option key={name} value={name} />)}</datalist>
            {errorText("category")}
          </label>
          <label htmlFor={`${id}-uom`}>
            <span>Unit</span>
            <input {...field("uom")} list={`${id}-units`} value={values.uom} onChange={(event) => set("uom", event.target.value)} />
            <datalist id={`${id}-units`}><option value="Pcs" /><option value="Unit" /><option value="Set" /><option value="Box" /><option value="Roll" /><option value="Litre" /><option value="Metre" /></datalist>
          </label>

          {!editing ? (
            <label htmlFor={`${id}-openingStock`}>
              <span>Stock on the shelf now</span>
              <input {...field("openingStock")} type="number" min="0" step="1" inputMode="numeric" value={values.openingStock} onChange={(event) => set("openingStock", event.target.value)} />
              {errorText("openingStock")}
            </label>
          ) : null}
          <label htmlFor={`${id}-price`}>
            <span>Unit price (RM)</span>
            <input {...field("price")} type="number" min="0" step="0.01" inputMode="decimal" value={values.price} onChange={(event) => set("price", event.target.value)} />
            {errorText("price")}
          </label>
          <label htmlFor={`${id}-minStock`}>
            <span>Minimum stock</span>
            <input {...field("minStock")} type="number" min="0" step="1" inputMode="numeric" value={values.minStock} onChange={(event) => set("minStock", event.target.value)} />
            <small>Reorder when stock reaches this.</small>
            {errorText("minStock")}
          </label>
          <label htmlFor={`${id}-maxStock`}>
            <span>Maximum stock</span>
            <input {...field("maxStock")} type="number" min="0" step="1" inputMode="numeric" value={values.maxStock} onChange={(event) => set("maxStock", event.target.value)} />
            <small>Order up to this amount.</small>
            {errorText("maxStock")}
          </label>
          <label htmlFor={`${id}-partRank`}>
            <span>Part rank</span>
            <select id={`${id}-partRank`} value={values.partRank} onChange={(event) => set("partRank", event.target.value)}>
              <option value="">Not ranked</option>
              <option value="A">A: critical, stops a machine</option>
              <option value="B">B: important</option>
              <option value="C">C: general</option>
            </select>
          </label>
          <label htmlFor={`${id}-stockRank`}>
            <span>How often it's used</span>
            <select id={`${id}-stockRank`} value={values.stockRank} onChange={(event) => set("stockRank", event.target.value)}>
              <option value="">Not set</option>
              {movementOptions.map((option, index) => <option key={option} value={option}>{movementNames[index]}</option>)}
            </select>
          </label>
          <label htmlFor={`${id}-supplier`}>
            <span>Supplier</span>
            <input {...field("supplier")} list={`${id}-suppliers`} value={values.supplier} onChange={(event) => set("supplier", event.target.value)} />
            <datalist id={`${id}-suppliers`}>{suppliers.map((name) => <option key={name} value={name} />)}</datalist>
          </label>
          <label htmlFor={`${id}-leadTime`}>
            <span>Lead time</span>
            <input {...field("leadTime")} value={values.leadTime} onChange={(event) => set("leadTime", event.target.value)} placeholder="2 weeks" />
          </label>
          {editing ? (
            <label className="span-2 part-form-toggle" htmlFor={`${id}-active`}>
              <input id={`${id}-active`} type="checkbox" checked={values.active} onChange={(event) => set("active", event.target.checked)} />
              <span>
                <strong>Active part</strong>
                <small>Untick when the store no longer stocks it. Inactive parts leave the counts and the reorder list.</small>
              </span>
            </label>
          ) : null}
        </div>

        <footer>
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-button">{editing ? "Save changes" : "Add part"}</button>
        </footer>
      </form>
    </dialog>
  );
}
