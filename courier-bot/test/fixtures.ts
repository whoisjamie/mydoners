import type { CourierAssignedData } from "@mydoners/shared-contracts";

export function courierOrder(overrides: Partial<CourierAssignedData> = {}): CourierAssignedData {
  return {
    customerName: "Test Customer",
    customerPhone: "+998901234567",
    latitude: 41.3111,
    longitude: 69.2797,
    landmarkAddress: "Test address",
    paymentType: "CLICK",
    paymentStatus: "PAID",
    amountToCollect: 0,
    courierNotes: null,
    ...overrides,
  };
}
