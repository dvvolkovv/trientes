/**
 * Цена строки заказа из оптового прайса производителя (слайс EQ, ТЗ WPP 18 п. 4).
 *
 * **Валюта прайса обязана совпадать с валютой заказа.** Дефект, который поймал живой
 * прогон EW: прайс в EUR подставлялся в заказ, заведённый в USD, и документ говорил
 * «6 USD по прайсу» при цене производителя 6 EUR. Валюты в этом проекте не складываются
 * и не пересчитываются (CK, CL, EI), поэтому не та валюта — это **нет цены**: её
 * согласуют люди, а выдуманный курс был бы ложью в документе.
 */
import { wholesalePriceForSupply } from "@/lib/products/wholesale-read";

export type ListedPrice = { price: number; currency: string; rowId: string; unit: string };

export async function listedPriceFor(input: {
  productId: string;
  buyerCompanyId: string;
  supplierCompanyId: string | null;
  qty: number;
  country: string | null;
  /** Валюта документа; `null` — валюта ещё не выбрана, и её задаёт сама цена. */
  orderCurrency: string | null;
}): Promise<ListedPrice | null> {
  const listed = await wholesalePriceForSupply({
    productId: input.productId,
    buyerCompanyId: input.buyerCompanyId,
    supplierCompanyId: input.supplierCompanyId,
    qty: input.qty,
    country: input.country,
  });
  if (!listed) return null;
  if (input.orderCurrency && listed.currency.toUpperCase() !== input.orderCurrency.toUpperCase()) return null;
  return listed;
}
