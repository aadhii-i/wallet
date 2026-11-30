# Chamelo welcome page and visual identity

## Purpose and contribution

We translated the supplied chameleon-themed reference into a responsive welcome
page and adopted **Chamelo** as the displayed product name. QD-Wallet remains the
research project and the existing technical identity. This milestone adds the
presentation layer to the previously implemented individual and shared wallet
flows; it does not claim authorship of the underlying shared-signing work.

The reference's vivid neon colours were softened at the project owner's request.
The result uses charcoal surfaces, muted jade, restrained lavender, an original
chameleon mark, and a desaturated mascot. Laptop and phone illustrations are
rendered as independent decorative elements, clearly labelled as illustrative.
They never read real balances, account metadata, keys or signing state.

## Behaviour and boundaries

New users see the design at the existing welcome step. Create and recovery
buttons retain their existing destinations and safety checks. The public
`/welcome` introduction is also accessible from the unlock screen; its action
returns through the normal entry gate. Existing locked wallets remain locked.
The landing-page light/dark switch changes only this page's presentation and
does not overwrite the wallet's theme settings.

Navigation links lead to features, chains, security and help sections. Mobile
navigation exposes its expanded state to assistive technology. The page includes
a skip link, keyboard focus indicators, reduced-motion support and native
expandable help sections. Display labels, the common logo, browser title and
transaction receipt branding use Chamelo. Storage namespaces, account derivation,
backup formats, signing messages, network identifiers and membership protocols
are unchanged, preserving compatibility with existing wallets.

The copy distinguishes native blockchain signatures from Threshold Raccoon
approvals, identifies the trusted-dealer limitation and shared testnet scope,
and explains the additional shared-wallet recovery requirements. It does not
advertise an available Android binary, browser extension or fully quantum-safe
native transactions.

## Verification

The frontend unit suite passed **267 tests**, with **3 existing skips**. All
**13 receipt tests** passed after the display-brand update. Type checking and the
**18-route production build** passed. Browser checks passed at 1440, 1024, 768,
390 and 320 pixel widths with no horizontal document overflow. The checks also
verified mobile navigation, security disclosures, both visual themes, existing
create/import destinations, and the locked-vault introduction/return journey.
The isolated browser fixture produced no runtime page errors. No public
transaction was initiated or submitted, and the user's browser storage was not
used for these checks.

This is browser-responsive web UI, not evidence of native Android compatibility
or a complete security audit. The larger signing and recovery regression results
remain documented in the preceding usability milestone.

## Illustration provenance

The project asset is saved at
`apps/web/public/images/chamelo-chameleon.png`. It was created with the built-in
image-generation tool using the supplied page as a visual reference, then
copied into the project. The original output is retained outside the repository.
The final website softens the illustration through a local CSS saturation filter.
The device illustrations are code-native artwork. The original code-native logo
was subsequently replaced with the project owner's supplied chameleon artwork,
prepared with a transparent background at
`apps/web/public/images/chamelo-logo.png`. The shared logo component uses this
asset throughout the interface. The calmer page palette remains unchanged.

The mascot is positioned inside the laptop illustration, with both sharing the
same perspective transform. Its foot margin is compensated proportionally rather
than through separate phone/desktop offsets, and a subtle contact shadow anchors
it to the bezel. Logo-specific responsive selectors target the image rather than
the unrelated action icons.

Logo preparation used the built-in image editor with this prompt: Remove the
dark navy background, background glow and empty margins from the supplied logo;
preserve the right-facing head, eye, scales, curled tail, orientation and colours.
Output the complete centred mark on a transparent square canvas with small,
even padding, smooth alpha edges and no text, badge or exterior shadow.

Generation prompt: Create one polished premium 3D chameleon mascot cutout for a
crypto wallet website, inspired by the reference's rainbow chameleon. Reference
role: visual style and mascot inspiration only. No text, logo, UI, devices or
coins. Side profile facing left, entire body visible with a curled spiral tail,
perched on an invisible horizontal ledge. Emerald face and front legs, turquoise
middle, blue and violet dorsal spines, purple tail; detailed reptile scales,
approachable expression and studio edge lighting. Wide composition on a
transparent background, positioned for use above a CSS laptop on a dark website.

## Next review

Collect feedback on the new name, readability and visual balance on real phones.
Continue the separate recovery, live-network and independent security release
checks before presenting the product as ready for real funds.
