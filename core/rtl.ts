// The direction a paragraph reads in, by its first letter (as dir="auto" decides it): Arabic and Hebrew run right to left.
const RTL = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;
export const isRtl = (text: string) => RTL.test(/\p{L}/u.exec(text)?.[0] || "");

const DECODE: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"' };
const words = (xml: string) => xml.replace(/<(?:annotation|style|script)\b[\s\S]*?<\/(?:annotation|style|script)>/g, "").replace(/<[^>]*>/g, "").replace(/&(\w+);/g, (m, e) => DECODE[e] ?? " ");

/** A page's HTML with dir="rtl" on each right-to-left block (paragraph, heading, cell, and a list by its first item). */
export function htmlDirections(html: string) {
  if (!RTL.test(html)) return html;
  return html
    .replace(/<(ul|ol)(\s[^>]*)?>(?=\s*<li\b[^>]*>([\s\S]*?)<\/li>)/g, (m, tag, attrs = "", first) => (isRtl(words(first)) && !/\bdir=/.test(attrs) ? `<${tag}${attrs} dir="rtl">` : m))
    .replace(/<table(\s[^>]*)?>(?=\s*(?:<caption>[\s\S]*?<\/caption>\s*)?(?:<thead>\s*)?<tr[^>]*>\s*<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>)/g, (m, attrs = "", first) => (isRtl(words(first)) && !/\bdir=/.test(attrs) ? `<table${attrs} dir="rtl">` : m))
    .replace(/<(p|li|h[1-6]|td|th|figcaption|dt|dd)(\s[^>]*)?>([\s\S]*?)(?=<\/\1>)/g, (m, tag, attrs = "", inner) => (isRtl(words(inner)) && !/\bdir=/.test(attrs) ? `<${tag}${attrs} dir="rtl">${inner}` : m));
}

// What may stand after <w:bidi/> in a paragraph's properties, and after <w:rtl/> in a run's: the order is fixed.
const AFTER_BIDI = /<w:(?:adjustRightInd|snapToGrid|spacing|ind|contextualSpacing|mirrorIndents|suppressOverlap|jc|textDirection|textAlignment|textboxTightWrap|outlineLvl|divId|cnfStyle|rPr|sectPr|pPrChange)\b/;
const AFTER_RTL = /<w:(?:cs|em|lang|eastAsianLayout|specVanish|oMath)\b/;
const insert = (xml: string, before: RegExp, tag: string) => { const at = before.exec(xml)?.index ?? xml.length; return xml.slice(0, at) + tag + xml.slice(at); };

/** A Word part with its right-to-left paragraphs and runs marked so. */
export function wordDirections(xml: string) {
  if (!RTL.test(xml)) return xml;
  return xml.replace(/<w:p(?:\s[^>]*)?>(?:(?!<w:p[\s>])[\s\S])*?<\/w:p>/g, (p) => {
    const said = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");
    if (!RTL.test(said)) return p;
    let out = p.replace(/<w:r(?:\s[^>]*)?>(?:(?!<\/w:r>)[\s\S])*<\/w:r>/g, (r) => {
      if (!RTL.test(words(r)) || /<w:rtl\b/.test(r)) return r;
      return /<w:rPr>/.test(r) ? r.replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/, (_, inner) => `<w:rPr>${insert(inner, AFTER_RTL, "<w:rtl/>")}</w:rPr>`) : r.replace(/^<w:r(?:\s[^>]*)?>/, (open) => `${open}<w:rPr><w:rtl/></w:rPr>`);
    });
    if (!isRtl(words(said)) || /<w:bidi\b/.test(out)) return out;
    out = /^<w:p(?:\s[^>]*)?>\s*<w:pPr>/.test(out)
      ? out.replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/, (_, inner) => `<w:pPr>${insert(inner, AFTER_BIDI, "<w:bidi/>")}</w:pPr>`)
      : out.replace(/^<w:p(?:\s[^>]*)?>/, (open) => `${open}<w:pPr><w:bidi/></w:pPr>`);
    return out;
  });
}
