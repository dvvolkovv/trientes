import { describe, expect, it } from "vitest";
import { requisitesOf } from "@/lib/books/map";

describe("реквизиты предприятия → Trientes Books (слайс KT)", () => {
  it("улица с домом одной строкой, пустое — null", () => {
    expect(requisitesOf({ legalName: " ALTA Invest GmbH ", registrationNumber: "", taxNumber: "ATU123", street: "Brehmstraße", houseNumber: "19", postalCode: "1020", city: "Wien" }))
      .toEqual({ legalName: "ALTA Invest GmbH", registrationNumber: null, taxNumber: "ATU123", street: "Brehmstraße 19", postalCode: "1020", city: "Wien" });
    expect(requisitesOf({ street: null, houseNumber: "5" }).street).toBe("5");
  });
});
