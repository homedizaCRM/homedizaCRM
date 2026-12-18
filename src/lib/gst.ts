/** GST state codes (first two digits of a GSTIN). */
export const GST_STATE_CODES: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
};

export type GstSplit = { cgst: bigint; sgst: bigint; igst: bigint };

/**
 * Split GST (in paise) for a supply. Same state for supplier and place of supply -> CGST + SGST,
 * otherwise IGST. Rate in basis points (18% = 1800). Rounds half up to the paisa.
 */
export function splitGst(
  taxablePaise: bigint,
  rateBps: number,
  supplierState: string,
  placeOfSupply: string,
): GstSplit {
  const total = (taxablePaise * BigInt(rateBps) + 5000n) / 10000n;
  if (supplierState === placeOfSupply) {
    const half = total / 2n;
    return { cgst: half, sgst: total - half, igst: 0n };
  }
  return { cgst: 0n, sgst: 0n, igst: total };
}
