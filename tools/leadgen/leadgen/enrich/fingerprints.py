"""Detect booking, CRM/marketing, e-commerce, form, dealer-platform and site-builder tech from raw HTML,
and chat or texting tools from the hosts a page loads.

Chat is never matched against page text: a scan of 35 dealer sites (crew update 2026-12-08b, 2.7) found
plain-text matching misses loaders and gives false hits (privacy opt-out lists naming chat vendors,
commented-out tags, a "podium off" setting). Chat tools are matched against host names only: hosts a
rendered page requested when the crawler has them, otherwise hosts in script src attributes and
`.src=` assignments of the raw HTML, with HTML comments removed."""

from __future__ import annotations

import re

# category -> {product: [regex, ...]}; matched case-insensitively against raw HTML.
FINGERPRINTS: dict[str, dict[str, list[str]]] = {
    "booking": {
        "MotorsportReg": [r"motorsportreg\.com"],
        "Calendly": [r"calendly\.com"],
        "Acuity": [r"acuityscheduling\.com", r"as\.me/"],
        "FareHarbor": [r"fareharbor\.com"],
        "Peek": [r"peek\.com/", r"book\.peek\.com"],
        "Checkfront": [r"checkfront\.com"],
        "Square Appointments": [r"squareup\.com/appointments", r"square\.site/book", r"app\.squareup\.com/appointments"],
        "Bookeo": [r"bookeo\.com"],
        "Xola": [r"xola\.com"],
        "Rezdy": [r"rezdy\.com"],
        "Eventbrite": [r"eventbrite\.com"],
        "Trackday Signup": [r"trackdaysignup", r"hooked-on-driving\.com"],
        "Wix Bookings": [r"wix-bookings", r"bookings-widget"],
        "SimplyBook": [r"simplybook\.me"],
    },
    "crm": {
        "HubSpot": [r"js\.hs-scripts\.com", r"hs-analytics", r"hsforms\.(net|com)", r"hubspot\.com"],
        "Salesforce": [r"salesforce\.com", r"\.force\.com", r"pardot\.com", r"pi\.pardot"],
        "Mailchimp": [r"mailchimp\.com", r"list-manage\.com", r"chimpstatic\.com"],
        "Klaviyo": [r"klaviyo\.com"],
        "ActiveCampaign": [r"activehosted\.com", r"activecampaign\.com"],
        "Zoho": [r"zoho\.com", r"zohopublic", r"salesiq\.zoho"],
        "Constant Contact": [r"constantcontact\.com", r"ctctcdn\.com"],
        "Keap": [r"infusionsoft\.com", r"keap\.com"],
        "HighLevel": [r"leadconnectorhq\.com", r"msgsndr\.com", r"gohighlevel"],
        "Pipedrive": [r"pipedrive\.com"],
    },
    "ecommerce": {
        "Shopify": [r"cdn\.shopify\.com", r"myshopify\.com"],
        "WooCommerce": [r"woocommerce", r"wc-ajax"],
        "BigCommerce": [r"bigcommerce\.com"],
        "Square Online": [r"square\.site"],
    },
    "forms": {
        "JotForm": [r"jotform\.com"],
        "Typeform": [r"typeform\.com"],
        "Google Forms": [r"docs\.google\.com/forms", r"forms\.gle"],
        "Wufoo": [r"wufoo\.com"],
        "Gravity Forms": [r"gform_wrapper", r"gravityforms"],
        "Contact Form 7": [r"wpcf7"],
    },
    # Dealer website platforms. Raw-page matching is fine here: they are the site itself, not a widget.
    "dealer_platform": {
        "Dealer Spike": [r"dealerspike"],
        "ARI": [r"arinet\.com", r"ari-cdn"],
        "DX1": [r"dx1app"],
        "Room58": [r"room58"],
        "Dealer.com": [r"static\.dealer\.com", r"(?<![a-z0-9-])dealer\.com/"],
    },
    "builder": {
        "Wix": [r"static\.wixstatic\.com", r"wix\.com website builder", r"_wixCssModules|wix-code"],
        "Squarespace": [r"squarespace\.com", r"static1\.squarespace"],
        "WordPress": [r"wp-content/", r"wp-includes/", r'generator" content="wordpress'],
        "GoDaddy": [r"img1\.wsimg\.com", r"godaddy website builder", r"websites\.godaddy"],
        "Weebly": [r"weebly\.com", r"editmysite\.com"],
        "Webflow": [r"webflow\.(com|io)", r"data-wf-site"],
        "Duda": [r"dudaone|multiscreensite|dudamobile"],
        "Shopify": [r"cdn\.shopify\.com"],
    },
}

_COMPILED: dict[str, dict[str, list[re.Pattern[str]]]] = {
    cat: {name: [re.compile(p, re.I) for p in pats] for name, pats in prods.items()}
    for cat, prods in FINGERPRINTS.items()
}

# When several builders match (e.g. Shopify + WordPress blog), prefer the one listed first.
_BUILDER_PRIORITY = list(FINGERPRINTS["builder"])


def detect(html_pages: list[str]) -> dict[str, list[str]]:
    """{category: sorted product names found on any page}."""
    found: dict[str, set[str]] = {cat: set() for cat in _COMPILED}
    for html in html_pages:
        for cat, prods in _COMPILED.items():
            for name, pats in prods.items():
                if name not in found[cat] and any(p.search(html) for p in pats):
                    found[cat].add(name)
    return {cat: sorted(names) for cat, names in found.items()}


def primary_builder(found: dict[str, list[str]]) -> str | None:
    names = found.get("builder", [])
    for b in _BUILDER_PRIORITY:
        if b in names:
            return b
    return None


# Chat, texting and AI-reply tools, matched against host names only (never page text).
CHAT_HOSTS: dict[str, list[str]] = {
    "Podium": [r"(^|\.)podium\.com$"],
    "Impel": [r"(^|\.)chat-cdn\.impel\.ai$"],  # cdn.impel.io alone is a photo viewer, not chat
    "LeadConnector": [r"(^|\.)leadconnectorhq\.com$", r"(^|\.)msgsndr\.com$"],
    "LiveChat": [r"(^|\.)livechatinc\.com$"],
    "LiveAdmins": [r"(^|\.)thelivechatsoftware\.com$"],
    "DP360": [r"(^|\.)dp360crm\.com$"],
    "CarNow": [r"(^|\.)carnow\.com$"],
    "DriveCentric": [r"(^|\.)drivecentric\.(com|io)$"],
    "ActivEngage": [r"(^|\.)activengage\.com$"],
    "Ekho": [r"(^|\.)ekho\.com$"],
    "TECOBI": [r"(^|\.)tecobi\.com$"],
    "Numa": [r"(^|\.)numa\.com$"],
    "Gubagoo": [r"(^|\.)gubagoo\.(com|io)$"],
    "CarChat24": [r"(^|\.)carchat24\.com$"],
    "Tidio": [r"(^|\.)tidio\.com?$"],
    "Tawk": [r"(^|\.)tawk\.to$"],
    "Intercom": [r"(^|\.)intercom\.io$", r"(^|\.)intercomcdn\.com$"],
    "Drift": [r"(^|\.)driftt?\.com$"],
    # Kenect: the widget's event host is chat. review-carousel-resource.kenect.com is a reviews widget and
    # never counts; resource.kenect.com alone is handled in detect_chat_hosts.
    "Kenect": [r"^int-widget-events\.kenect\.com$"],
}
KENECT_LOADER = "resource.kenect.com"

_CHAT_COMPILED = {name: [re.compile(p, re.I) for p in pats] for name, pats in CHAT_HOSTS.items()}
_HTML_COMMENT = re.compile(r"<!--.*?-->", re.S)
_SCRIPT_SRC = re.compile(r"<script\b[^>]*?\bsrc\s*=\s*[\"']([^\"']+)[\"']", re.I)
_SRC_ASSIGN = re.compile(r"\.src\s*=\s*[\"']([^\"']+)[\"']", re.I)
_HOSTISH = re.compile(r"^(?:https?:)?//([^/?#:]+)", re.I)


def norm_host(host: str) -> str:
    return host.strip().lower().split(":", 1)[0].removeprefix("www.").rstrip(".")


def script_hosts(html: str) -> set[str]:
    """Hosts a raw page loads scripts from: <script src> and `.src = "..."` assignments (loaders a cookie
    banner holds back), after removing HTML comments. Text, string lists and links are never read."""
    clean = _HTML_COMMENT.sub("", html)
    hosts: set[str] = set()
    for rx in (_SCRIPT_SRC, _SRC_ASSIGN):
        for url in rx.findall(clean):
            m = _HOSTISH.match(url.strip())
            if m:
                hosts.add(norm_host(m.group(1)))
    return hosts


def detect_chat_hosts(hosts: set[str], texting: bool = False) -> list[str]:
    """Sorted chat/texting tools among the hosts. `texting`: the page has an sms: link or says "text us",
    which is what makes Kenect's bare loader host count."""
    normed = {norm_host(h) for h in hosts if h}
    found = {name for name, pats in _CHAT_COMPILED.items() if any(p.search(h) for h in normed for p in pats)}
    if KENECT_LOADER in normed and texting:
        found.add("Kenect")
    return sorted(found)


def chat_needs_check(hosts: set[str], texting: bool = False) -> list[str]:
    """Tools seen but not proven to be chat: a person should look (Kenect's loader with no texting sign)."""
    normed = {norm_host(h) for h in hosts if h}
    if KENECT_LOADER in normed and "Kenect" not in detect_chat_hosts(normed, texting):
        return ["Kenect"]
    return []
