//! In-store weight and price barcodes (spec §8, SAL-014, HW-030): EAN-13 numbers of the GS1
//! restricted-circulation range (prefixes 20–29, and the UPC-style 02) printed by label scales
//! carry a PLU and a weight, a price or a count. The layouts are data: the regulatory pack lists
//! the conventions of the scales sold in Algeria (`scaleBarcodes`; GS1 Algeria publishes no
//! national layout), the shop's setting `scale.barcode_formats` replaces them. The EAN-13 check
//! digit is always verified; a layout's internal price/weight verifier digit is skipped (not
//! checked) and such layouts are never used to print.

use crate::catalog::codes::{ean13_check_digit, is_valid_ean13};
use crate::catalog::products::{self, Product};
use crate::company::{self, PriceMode};
use crate::error::AppError;
use crate::money::{Money, QTY_SCALE, Qty};
use crate::tax::tva::{self, Discount, LineInput};
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;
use specta::Type;
use std::sync::OnceLock;

pub const SETTING: &str = "scale.barcode_formats";
pub const MAX_LAYOUTS: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ScaleValue {
    Weight,
    Price,
    Count,
}

/// `PP` prefix, `C…` PLU, optional verifier `V`, `W…` value, EAN-13 check digit: 13 digits.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ScaleBarcodeLayout {
    pub prefix: String,
    pub plu_digits: u8,
    pub verifier: bool,
    pub value: ScaleValue,
    pub value_digits: u8,
    /// Implied decimals of the value: a weight in kg with 3 (grams), a price in DA with 0 or 2.
    pub decimals: u8,
}

impl ScaleBarcodeLayout {
    /// The field at fault, if any.
    pub fn problem(&self) -> Option<&'static str> {
        let p = self.prefix.as_bytes();
        let prefix_ok = p.len() == 2
            && p.iter().all(u8::is_ascii_digit)
            && (p.first() == Some(&b'2') || self.prefix == "02");
        if !prefix_ok {
            return Some("prefix");
        }
        if !(4..=6).contains(&self.plu_digits) {
            return Some("pluDigits");
        }
        if !(4..=6).contains(&self.value_digits)
            || 2 + self.plu_digits + u8::from(self.verifier) + self.value_digits != 12
        {
            return Some("valueDigits");
        }
        let most = match self.value {
            ScaleValue::Weight => 3,
            ScaleValue::Price => 2,
            ScaleValue::Count => 0,
        };
        if self.decimals > most {
            return Some("decimals");
        }
        None
    }

    /// Milli-units (weight, count) or centimes (price) per unit of the printed value.
    fn unit(&self) -> Option<i64> {
        match self.value {
            ScaleValue::Weight => 10_i64.checked_pow(u32::from(3_u8.checked_sub(self.decimals)?)),
            ScaleValue::Price => 10_i64.checked_pow(u32::from(2_u8.checked_sub(self.decimals)?)),
            ScaleValue::Count => (self.decimals == 0).then_some(QTY_SCALE),
        }
    }
}

pub fn validate_layouts(layouts: &[ScaleBarcodeLayout]) -> Result<(), AppError> {
    if layouts.len() > MAX_LAYOUTS {
        return Err(AppError::validation("layouts", "value_invalid"));
    }
    for (i, layout) in layouts.iter().enumerate() {
        if let Some(field) = layout.problem() {
            return Err(AppError::validation(
                &format!("layouts.{i}.{field}"),
                "value_invalid",
            ));
        }
        if layouts.iter().take(i).any(|l| l.prefix == layout.prefix) {
            return Err(AppError::validation(
                &format!("layouts.{i}.prefix"),
                "prefix_taken",
            ));
        }
    }
    Ok(())
}

pub fn check_setting(value: &serde_json::Value) -> Result<(), AppError> {
    if value.is_null() {
        return Ok(());
    }
    let layouts: Vec<ScaleBarcodeLayout> = serde_json::from_value(value.clone())
        .map_err(|_| AppError::validation("value", "value_invalid"))?;
    validate_layouts(&layouts)
}

pub fn valid_setting(value: &serde_json::Value) -> bool {
    check_setting(value).is_ok()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ScaleCode {
    pub prefix: String,
    pub plu: u32,
    pub value: ScaleValue,
    /// Weight or count in milli-units, price in centimes.
    pub raw: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct ScaleScan {
    pub code: ScaleCode,
    pub label_price: Option<Money>,
    pub till: Option<Money>,
    pub difference: Money,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScaleHit {
    pub product: Product,
    pub qty: Qty,
    pub scan: ScaleScan,
}

pub fn pack_layouts() -> &'static [ScaleBarcodeLayout] {
    static DEFAULTS: OnceLock<Vec<ScaleBarcodeLayout>> = OnceLock::new();
    DEFAULTS.get_or_init(|| match crate::datapack::bundled() {
        Ok(pack) => pack.scale_barcodes.default_layouts,
        Err(error) => {
            tracing::error!(%error, "no scale barcode layouts: the data pack is invalid");
            Vec::new()
        }
    })
}

pub fn layouts(conn: &Connection) -> Result<Vec<ScaleBarcodeLayout>, AppError> {
    let shop: Option<Vec<ScaleBarcodeLayout>> = crate::settings::get(conn, SETTING)?;
    Ok(shop.unwrap_or_else(|| pack_layouts().to_vec()))
}

pub fn parse(code: &str, layouts: &[ScaleBarcodeLayout]) -> Option<ScaleCode> {
    let code = code.trim();
    if !is_valid_ean13(code) {
        return None;
    }
    let layout = layouts
        .iter()
        .find(|l| l.problem().is_none() && code.starts_with(l.prefix.as_str()))?;
    let body = code.get(2..12)?;
    let plu_end = usize::from(layout.plu_digits);
    let value_start = plu_end + usize::from(layout.verifier);
    let plu: u32 = body.get(..plu_end)?.parse().ok()?;
    let value: i64 = body.get(value_start..)?.parse().ok()?;
    Some(ScaleCode {
        prefix: layout.prefix.clone(),
        plu,
        value: layout.value,
        raw: value.checked_mul(layout.unit()?)?,
    })
}

pub fn encode(layout: &ScaleBarcodeLayout, plu: u32, raw: i64) -> Option<String> {
    if layout.problem().is_some() || layout.verifier || raw <= 0 || plu == 0 {
        return None;
    }
    let unit = layout.unit()?;
    let value = raw.checked_add(unit / 2)? / unit;
    let (pw, vw) = (
        usize::from(layout.plu_digits),
        usize::from(layout.value_digits),
    );
    let plu_max = 10_u64.checked_pow(u32::from(layout.plu_digits))?;
    let value_max = 10_i64.checked_pow(u32::from(layout.value_digits))?;
    if u64::from(plu) >= plu_max || value == 0 || value >= value_max {
        return None;
    }
    let body = format!("{}{plu:0pw$}{value:0vw$}", layout.prefix);
    let check = ean13_check_digit(&body)?;
    Some(format!("{body}{check}"))
}

/// Resolves a scanned scale code by matching `plu` and `is_weighed` (when the layout
/// carries weight/price) first so a weighed item from a scale is preferred even if a
/// non-weighed item shares the same PLU; falls back to the first matching active product.
pub fn resolve(conn: &Connection, code: &str) -> Result<Option<ScaleHit>, AppError> {
    let Some(parsed) = parse(code, &layouts(conn)?) else {
        return Ok(None);
    };
    let by_weight = matches!(parsed.value, ScaleValue::Weight | ScaleValue::Price);
    let id: Option<String> = if by_weight {
        conn.query_row(
            "SELECT id FROM products
             WHERE plu = ?1 AND archived_at IS NULL
             ORDER BY (is_weighed = 1 AND unit_code = 'kg') DESC, is_weighed DESC, rowid ASC
             LIMIT 1",
            [parsed.plu],
            |r| r.get(0),
        )
        .optional()?
    } else {
        conn.query_row(
            "SELECT id FROM products
             WHERE plu = ?1 AND archived_at IS NULL
             ORDER BY rowid ASC
             LIMIT 1",
            [parsed.plu],
            |r| r.get(0),
        )
        .optional()?
    };
    let Some(id) = id else {
        return Err(AppError::rejected(
            json!({ "plu": parsed.plu }),
            "scale_plu_unknown",
        ));
    };
    let product = products::get(conn, &id)?;
    if by_weight && (!product.is_weighed || product.unit_code != "kg") {
        return Err(AppError::rejected(
            json!({ "plu": parsed.plu, "productId": product.id }),
            "scale_product_not_weighed",
        ));
    }
    let invalid = || AppError::validation("code", "value_invalid");
    let (qty, label) = match parsed.value {
        ScaleValue::Weight | ScaleValue::Count => (Qty(parsed.raw), None),
        ScaleValue::Price => {
            if !product.sell_price.is_positive() {
                return Err(AppError::rejected(
                    json!({ "plu": parsed.plu }),
                    "scale_price_missing",
                ));
            }
            let mode = company::get(conn)?
                .ok_or_else(|| AppError::conflict("setup_required"))?
                .price_mode;
            let per_kg = charged(mode, &product, Qty::ONE)?;
            let qty = Money(parsed.raw)
                .mul_div(QTY_SCALE, per_kg.0)
                .ok_or_else(invalid)?;
            (Qty(qty.0), Some((Money(parsed.raw), mode)))
        }
    };
    if !qty.is_positive() {
        return Err(invalid());
    }
    let (label_price, till, difference) = match label {
        Some((label, mode)) => {
            let till = charged(mode, &product, qty)?;
            let difference = till.checked_sub(label).ok_or_else(invalid)?;
            (Some(label), Some(till), difference)
        }
        None => (None, None, Money::ZERO),
    };
    Ok(Some(ScaleHit {
        product,
        qty,
        scan: ScaleScan {
            code: parsed,
            label_price,
            till,
            difference,
        },
    }))
}

fn charged(mode: PriceMode, product: &Product, qty: Qty) -> Result<Money, AppError> {
    let line = LineInput {
        unit_price: product.sell_price,
        qty,
        discount: Discount::None,
        rate: product.tax_rate_bp,
    };
    Ok(tva::compute_line(mode, &line)?.total_ttc)
}

pub fn internal_prefix_overlaps(conn: &Connection) -> Result<Vec<String>, AppError> {
    let internal: String = crate::settings::get(conn, "products.internal_ean_prefix")?;
    Ok(layouts(conn)?
        .into_iter()
        .map(|l| l.prefix)
        .filter(|p| internal.starts_with(p.as_str()))
        .collect())
}
