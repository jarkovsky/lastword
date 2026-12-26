# The editor's interface

Read this before you change `src/client`. Paths are in `packages/lastword`. The editor lives inside someone else's app, and most of these rules were paid for with a bug.

Anything about clicking, typing or focus needs real input to check. Run `pnpm test:browser`. Tests are named here by their titles.

## The page

### Load the button first

The editor is in every page of the app, and most of the time nobody uses it. So a page loads only `src/client/start.ts`, which decides whether there is an editor at all, and `src/client/standby.ts`: the round button, its keys, and the stream of the hub. `Editor` and all it imports are fetched once the page has loaded and is idle. They run when the person calls the editor, or when the page has to show an edit that is on its way.

- **Every page loads what `standby.ts` imports.** Keep out of it what the button does not need.
- **No press is lost.** A click or a key that comes before the editor is kept, and done once it is there (`Standby.load`).
- **The editor can start at any time:** long after the page, or before React has it. What it does at its start waits for `Hydration.settledFor` before it changes a text, as anywhere else.

Tests are in `test/browser/loading.test.js`.

### Hidden means gone

Until the person calls the editor (`Editor.open`), it shows its round button and nothing else: no tools, no card, no marker, no outline. No mode is on, so the page gets every click and key. Anything new you draw must go when the editor is hidden.

What was changed and not sent still reads the new way. That is the page, not the editor.

### While a mode is on, the page hears nothing

It hears no clicks, no keys typed into an edit, and no pointer movement (`src/client/pointing.ts`). UI libraries move focus to what the pointer is over, and pull it back into an open dialog. Either takes the keyboard away from the text being typed.

### Never cancel what comes before `mousedown`

An edit starts from `mousedown`. A browser that sees `pointerdown` or `touchstart` cancelled sends no mouse events after it. `cancelsDefault` in `src/client/events.ts` decides. Test: "what comes before mousedown is never cancelled".

### Never type over hidden words or data

`hiddenFromEye` in `src/client/unseen.ts` is the one place that says what is hidden.

- **Hidden words that take no room**, such as a label for screen readers, are taken out of the copy while it is typed into. They are put back before the copy is compared with the block (`putBack`, called by `Typing.commit`).
- **Hidden words that keep their room** cannot be typed into. A change that would reach them is made by hand to the words that are seen (`keepUnseen`).
- **Data in a text** (`data-lw-locked`) cannot be taken out, so it is kept in the second way. Chrome deletes it with the words beside it whenever its selection reaches it, and does not show that, as when a person selects to the end of the line.

Prefer the first way. Next to a part that cannot be typed into, at the start or end of a text, Chrome's own select-all, deletion and input methods do nothing or the wrong thing.

## Drawing

### Rest while nothing moves

What is drawn on the page is placed on every frame only while something moves, and for a moment after. Then `Stage` sleeps. `src/client/movement.ts` wakes it for whatever may move an element: a scroll, a change of the markup, a transition, a font that arrives. Some changes tell of nothing, such as a rule that a script adds to a style sheet. For those it looks at the page a few times a second (`GLANCE_MS`), and only while a mode is on or something is drawn on the page.

Do not start a loop of frames of your own. Give your part a `place`, and call `Stage.wake` when you move something that nothing tells of.

Tests are in `test/browser/idle.test.js`.

### Draw behind the wait for the release

A button that is replaced while it is held gets no click. The editor's buttons are rebuilt on every render, so `Stage.render` in `src/client/stage.ts` waits for the release. Keep new drawing code behind that wait.

Two cards are not rebuilt each time:

- **The card of an element** (`src/client/element-cards.ts`) is drawn again only when what it shows has changed. The box a note is answered in is kept, because a box that is replaced loses its text and the keyboard. What a button does is looked up at the press, not when the card was drawn.
- **The card of a text's versions** (`src/client/wordings.ts`) keeps its buttons and changes only what they say, so that the keyboard stays where it is.

### Let the browser hold what is drawn on an element

`src/client/pins.ts` uses CSS anchor positioning. A script that follows scrolling is always a frame behind. Four things keep it working:

1. Pins are children of the editor's element in the page, not in its shadow root, which cannot see the page's anchor names.
2. The editor's element stays last in its parent. An element in a fixed box that comes later in the page cannot be an anchor.
3. An element gets its anchor name through a `data-lw-pin` attribute, so only once React has hydrated it.
4. A pin's measured place is trusted only when nothing has scrolled for a moment. Right after a scroll the browser reports where it was.

### Controls are glass, marks are ink

Colours and surfaces are in `src/client/styles.ts`. The two tones and the round button, which every page loads, are in `src/client/base-styles.ts`.

- **Glass** is for the round button, the tools, cards, menus, tips and toasts: a translucent fill that blurs the page. Inside a card everything is a plain fill. Never put glass on glass.
- **Ink** is for outlines, name tags and markers: solid and thin, to read on whatever is under them.
- There is one accent, ink: near black or near white. Red is for what failed. Green is for what landed, and for the light of an agent that is there.
- Every text keeps a contrast of 4.5:1 with a black or a white page behind the glass.

A blur on an element hides the page from the blurs inside it. So:

- the agent's card and the tools, which hold glass, draw their own on a `::before` behind them;
- the editor's element and the pins get no blur and no filter;
- the editor's element gets no transform either, which, like a filter, would make it the box its pins are placed in.

### Take the tone from the page

The editor is light or dark by the colour the page paints behind its content (`src/client/tone.ts`), not by `prefers-color-scheme`, which says nothing of an app that keeps one look. It is read again when the root element or the body changes an attribute, the page adds a style sheet, or the system's preference changes. Each tone is one block of custom properties on the editor's element. Pins take them from there.

### Nothing moves or grows under the pointer

A marker, a tool and the round button change only their fill. No lift, no scale, no label sliding out, no shadow that changes their box. The outline of what is under the pointer and of what is picked are the same box.

A marker hides none of the words it marks. It has a few places (`markerSpots` in `src/client/marker-spot.ts`), the best one first: past the end of the last line, over the end of the first, under the end of the last. On something that holds blocks of its own, such as a card: its top edge, its bottom edge, the other end of that. It takes the first that is whole in the window and free of another marker.

Test: "nothing the editor draws moves or grows under the pointer".

## Where things stand

### What is drawn for something in the window is whole in it

One rule, in one place: `Pins.place` in `src/client/pins.ts` moves a pin as far as it takes to be whole in the window (`src/client/bounds.ts`). So it holds for whatever you add. What belongs to an element that is out of the window goes with that element.

- **An outline** is laid over its element, wherever that is, and is not moved (`laid`). It is drawn 4 pixels outside the element, or less where the window ends sooner.
- **A card** is put by `Spots.put` in `src/client/spots.ts`, the one next to a text and the one of a marker alike. It takes the first place that has room for all of it. When none has, it is fitted into the most room under or over its element and scrolls inside itself. Only when there is hardly any does it lie over the element, where it hides the fewest words.
- **A card that grows** stays on its side while that has enough room, so that it does not jump away from the person who types in it. Where staying would leave it on the element, it stays only while it is whole.
- **A card of versions** keeps clear of the largest of them. Where it has to lie on the element, it stays where it lies while the person flips, so that the tabs do not move from under the pointer.
- **In the middle of a scroll** nothing is decided anew: each part keeps its place against its element. The browser holds it there, and a script would be a frame behind.
- **The agent's card** gives way before the tools do: its conversation first, then the box for writing.

Test: `test/browser/in-window.test.js`. `outOfWindow` in `support/window.js` names what is cut. Ask it about anything new you draw.

### Start on the right

An app seldom has anything there. The button and the agent's card start in the bottom right corner, and the tools on the right edge above the card.

- **The tools** settle at the nearer side edge, never in the middle of the page. They stay above the card when it is in the corner of their side, and have the whole edge when it is not.
- **The agent's card** settles in the left corner, the middle or the right corner of the bottom edge (`src/client/dock-place.ts`). A window too narrow for three places keeps it in the right corner, with nothing to drag (`ROOM_FOR_THREE` in `src/client/corner.ts`).
- **The button** waits where the card is, so that calling the editor moves nothing across the window. It steps aside, away from the corner, for another tool's button (`Launcher.stepAside`). Next.js puts its own in the bottom left.
- **The card of an element** keeps clear of the agent's card wherever another place leaves the element in sight. When none does, it covers the agent's card and not the element (`Spots.put`).

### A press is a drag only once it has moved

The tools and the head of the agent's card can be dragged (`src/client/drag.ts`). The drag is followed on the window and cancels nothing, so a press that stays put still ends in its click. The click that ends a drag is dropped.

### The head of the agent's card never cuts a word

`CardHead.fit` in `src/client/card-head.ts` fits it to its width each time it is drawn, shown or resized. The agent's own words give way first, then the word on **Stop**, then the later parts of where the changes stand, which are counted together. What is left out is in the buttons' titles.

Something new in the head needs a place in that order, and a case in the test "the head of the agent's card cuts no word, even as narrow as a phone".

## Keyboard and explanations

### The keyboard goes round the editor while it is open

Tab from the last stop goes to the first, and Shift+Tab from the first to the last (`src/client/ring.ts`). The editor's element is last in the page, so the browser would otherwise hand the keyboard to the page and scroll it. Anything new that takes the keyboard joins as the browser orders it: pins first, then the editor's own root.

Hidden, the editor is its button alone, and Tab passes it like any button of the page.

Test: "Tab goes round the editor from every card and box, never into the page".

### Explain what a word cannot

Buttons are explained in three ways:

- **A tool** draws its name and its key beside it (`data-tip` in `src/client/rail.ts`).
- **A control that needs more than a line** names its explanation with `data-explain`: the Live switch and **Clip** on the agent's card. `Editor.explain` gives the text and `src/client/tip.ts` draws it, for the pointer and for the keyboard. It is asked for each time it is shown, and its button is looked up again after every render, since the button may have been replaced. It takes no click and no focus, and goes when the editor is hidden.
- **Any other button** has a `title`, if its word does not say enough. A `title` comes late, and never to the keyboard. Use `data-explain` for anything a person must know.

A control that is drawn again keeps the keyboard only if it has a `data-line` of its own (`src/client/controls.ts`). On the card of an element, a button keeps it when one with the same words comes in its place.

### Listen for the pointer inside the editor

Moving from one element to another in the same shadow root is heard in that root only, never on the window. Listen in the editor's root and in each pin's (`Tips.watch`). Test: "a button is explained when the pointer comes to it from elsewhere in the editor…".
