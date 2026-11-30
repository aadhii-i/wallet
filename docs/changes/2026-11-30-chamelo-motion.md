# Chamelo motion and 3D presentation

## Scope and contribution

We added the requested motion layer to the Chamelo introduction. This extends
the existing visual identity and shared-wallet explanation, without changing
account derivation, membership, threshold protocols or transaction approval.
The sample dashboard is a separate illustration and does not display live funds.

## Implementation

### 1 December review correction

The first layout placed the orbit beside the hero mascot, making the composition
crowded. We moved the canvas into its own bounded area in the Security card.
The laptop and attached mascot remain the only device artwork in the hero.
Antialiasing improves the larger scene's edges, with the same DPR cap and failure
guards. The scene is loaded only after its Security card enters view.

The first eligibility rule also disabled all motion in a narrow desktop panel.
The project owner's actual browser was 504 pixels wide. We separated inexpensive
CSS/DOM motion from the larger-screen WebGL/scroll runtime. Compact views now
have a visible floating preview, word entrances, section reveals and animated
sample tabs/balances. Reduced-motion and data-saving preferences still disable
automatic motion. A header control pauses and resumes the page's optional
animations; it does not change OS preferences or the wallet's security settings.
The 3D scene uses pointer and device-capacity checks independently of viewport
width. A compact mouse-equipped desktop can render it when scrolled into view;
touch-oriented devices retain the static scene fallback. Only the pinned/smooth
scroll runtime keeps the wider-screen requirement.

The corrected build passed **281 frontend tests**, with **3 existing skips**,
and all **9 motion browser scenarios**. The new regression reproduces the 504px
panel, checks actual running animations and pause/resume, and confirms the scene
belongs to Security rather than the hero. The production export and its type
checks passed. We also reloaded the project owner's actual browser panel and
observed the preview's changing position with motion enabled.

### Original motion layer

The hero includes a lazily loaded Three.js scene through React Three Fiber and
Drei. A softly lit orb and wallet-lock object float among orbiting blockchain
marks. Idle rotation and cursor tilt are deliberately small. The existing
chameleon remains attached to the laptop; both inherit the same scroll-driven
perspective. There is no chameleon GLB model in the current assets. The scene
contains a labelled model-integration TODO for a reviewed, local model loaded
with `useGLTF`; no nonexistent model or remote decoder is requested.

`TiltCard` provides reusable pointer tilt, glare and spring return. Transform
ownership is separated: section reveals affect the outer wrapper, card tilt
affects the article, and a small decorative float affects its contents.

Lenis smooth scrolling uses GSAP's existing ticker with its own automatic frame
loop disabled. ScrollTrigger handles the hero layers, once-only staggered section
reveals, dashboard flattening and the muted green-to-purple background shift.
The signing explanation pins on eligible desktop devices, advances through three
steps and draws connecting lines. All three descriptions remain in document
order and readable with the optional runtime disabled.

The synthetic dashboard includes individual/shared tabs, a spring-driven tab
indicator, a count-up example balance, an illustrated chart stroke and staggered
example rows. Its values are explicitly labelled as examples. The tabs support
arrow keys, Home and End and have tab/panel semantics. They never switch the real
wallet's mode, request balances, approve payments or communicate with a chain.

AnimatePresence fades, slightly scales and briefly blurs the public introduction
when leaving through an ordinary internal link. Modified clicks, downloads,
external links and same-page anchors retain their normal behaviour. Secret-bearing
application screens never enter this presence tree: no application snapshot,
exit animation or wallet-shell remount is used for the effect. Returning to the
introduction keeps its headline entrance animation.

## Performance, fallbacks and cleanup

The server and initial client render remain static. Enhanced motion is enabled
only on wide screens with a fine pointer, no reduced-motion preference, no data
saving or slow-connection hint, and no reported low core/memory budget. These
are conservative browser hints, not a reliable detector of every OS low-power
mode. Unknown optional device hints do not themselves disable an otherwise
eligible desktop.

The canvas import starts only when the eligible scene enters view. Device pixel
ratio is capped at two. Off-screen and hidden-document scenes use a stopped
render loop; elapsed animation time does not jump on resume. A static gradient
and Chamelo image remain underneath loading content and replace the scene if
WebGL creation fails or its context is lost. Core content and onboarding links
do not depend on the canvas. The scene uses local geometry, lights and generated
textures without remote environment maps, fonts or model downloads.

Leaving the landing page removes its Lenis owner, GSAP ticker callback, scoped
ScrollTriggers, pin spacers, observers and listeners. Partial setup failures roll
back the registered work. Changes to motion/device preferences are observed live
and restore the static presentation. No content-security policy was weakened.

## Dependencies and design references

New dependencies are pinned to exact versions: Fiber 9.8.2, Drei 10.7.9,
Three.js 0.187.0, GSAP 3.15.1, Lenis 1.3.29 and Three.js types 0.187.0.
The existing Motion package supplies card springs, demo transitions and the
public route transition. Dependency lifecycle-script restrictions remain intact.

We followed the primary documentation for [Fiber rendering performance](https://r3f.docs.pmnd.rs/advanced/scaling-performance),
[Lenis and GSAP ticker integration](https://github.com/darkroomengineering/lenis),
[ScrollTrigger pinning and cleanup](https://gsap.com/docs/v3/Plugins/ScrollTrigger/),
[Drei model loading](https://drei.docs.pmnd.rs/loaders/gltf-use-gltf) and
[Motion presence transitions](https://motion.dev/docs/react-animate-presence).

## Verification and release boundaries

The eighteen-route production export and its TypeScript checks passed.
All eight motion-specific browser scenarios passed: reduced motion, phone layout,
data saving, capped DPR and render-loop pause/resume, WebGL creation failure and
context loss, pinned story progression and route cleanup, live preference changes,
and tilt/tab behaviour. The final route-transition implementation was included
in that browser run. All cases also checked for unhandled page errors.

These checks use an isolated static server, synthetic device hints and software
WebGL. Production retains its conservative performance-caveat guard;
software-rendering overrides exist only in the browser test fixture. Blockchain
requests are blocked in these tests. A separate existing-vault regression check
passed at five viewport widths, including the public introduction's return to
password entry. Visual inspection covered the hero, dashboard and signing story
on desktop and phone, together with the light theme.

The final frontend suite passed **276 tests**, with **3 existing skips**, including
nine new policy cases. An existing
Bitcoin worker cryptographic test initially exceeded its default five-second
timeout during a concurrent build; the isolated rerun passed with the twenty-second
cryptographic-test allowance, without a change to signing code. The complete
final suite was then rerun with that allowance and passed. A changed-file
credential scan and the final whitespace check also passed.

This milestone adds presentation, not native Android packaging, a genuine
chameleon 3D model, cryptographic security guarantees or live transaction evidence.
Physical-device battery, thermal and screen-reader evaluation remains release
work. The existing testnet, trusted-dealer, native-signature and recovery
limitations continue to apply.
