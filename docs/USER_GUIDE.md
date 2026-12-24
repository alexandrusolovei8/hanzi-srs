# Hanzi SRS — User guide

_Versión en español: [GUIA_DE_USO.es.md](GUIA_DE_USO.es.md)_

## What the app is

Hanzi SRS helps you memorise Chinese words — the characters (hanzi), their pinyin and their
meaning — with flashcards you study a little every day.

It uses **spaced repetition**: each time you see a card you say how well you remembered it, and the
app schedules the next review for just before you would forget it. Words you know well come back
rarely; words you struggle with come back soon.

Everything you add stays **on your device** unless you set up cloud sync, so the
[backup section](#backups-read-this) matters.

**Just want to try it?** On a new install, tap **Load HSK1 Demo Deck (20 words)** on the home screen
(also in **Import words** and **Settings**).

## Install it on your iPhone

1. Open **Safari** and go to <https://alexandrusolovei8.github.io/hanzi-srs/>.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. From now on, open the app from its **Hanzi SRS** icon on the Home Screen.

> **Always use the icon.** On iPhone, the app opened from the Home Screen and the same page opened
> in a Safari tab keep **separate data**. Words you import in one do not appear in the other.

After the first visit, the app also opens without an internet connection.

On a computer, just open the same address in your browser.

## First steps: import your words

The app does not come with words. You add them from a spreadsheet saved as a **CSV file**.

### 1. Prepare the CSV file

The first row must be the header. Only `hanzi` is required:

| hanzi | pinyin | meaning   | tags           |
| ----- | ------ | --------- | -------------- |
| 你好  | nǐ hǎo | hello     | greeting\|hsk1 |
| 谢谢  | xièxie | thank you |                |
| 朋友  |        | friend    | people         |

- **pinyin** can have tone marks (`nǐ hǎo`) or numbers (`ni3 hao3`). If you leave it empty, the
  app fills it in.
- **meaning** is any text you like. If you leave it empty, it stays empty.
- **tags** are optional labels; separate several with `|`.

The easiest way is to start from a template. There are links to them on the import screen
(**Template (comma)** and **Template (semicolon, Excel ES/EU)**), and they are also in the
repository: [comma template](../public/templates/hanzi-srs-template.csv) ·
[semicolon template](../public/templates/hanzi-srs-template-semicolon.csv).

Save the file as **CSV UTF-8**. In Excel: **File › Save As** and choose
**CSV UTF-8 (Comma delimited)** — not the plain "CSV (Comma delimited)". The full rules (Numbers,
Google Sheets, limits, what each status means) are in [import-format.md](import-format.md).

### 2. Import it

1. On the home screen, tap **Import words**.
2. **1. CSV file** — choose your file.
3. **2. Deck** — pick an existing deck, or **New deck…** and type a name in **New deck name**
   (it starts as the file name). A deck is a group of words, for example one lesson.
4. Tap **Preview**.

If the file has a problem (wrong encoding, missing header, …), the app shows
**✕ The file was not imported** and says what to fix.

### 3. Check the preview and confirm

Nothing is saved yet. The preview shows a summary and one row per word, each with a status:

| Status      | What it means                                                        | Imported?                      |
| ----------- | -------------------------------------------------------------------- | ------------------------------ |
| + New       | Not in the deck yet.                                                 | yes                            |
| ↺ Restore   | A word you had deleted from this deck; it comes back.                | yes                            |
| = Duplicate | Repeated in the file, or already in the deck with the same data.     | no                             |
| ≠ Changed   | Already in the deck, but the file has different pinyin/meaning/tags. | only if you tick the box below |
| ✕ Error     | Empty hanzi, no Chinese characters, or extra cells.                  | no                             |
| ⚠ Warning   | Something to check (usually the pinyin). The row is still imported.  | yes                            |

- If your pinyin differs from the app's suggestion, the row gets a warning and your pinyin is
  **kept as written**. Tap **Use suggestion** on that row if you prefer the app's.
- Pinyin the app generated is marked **generated**.
- If some words are **Changed**, tick **Update the changed words (…) with the file's data** to
  apply the new data.

Tap **Import N words** to save, or **Back** to choose another file. At the end you see
**✓ Imported into …** with how many words were added, restored, updated and skipped. Tap **Done**,
or **Import more files**.

You can pick several files at once and put them all in one deck, or one deck per file (named
after the file). A broken file is listed under **Not imported** and the others are still imported.

Importing the same file twice does not create duplicates.

## Study every day

On the home screen you see what is waiting for you today, for example **12 cards due** and
"3 new · 2 learning · 7 to review", plus **Reviewed today: …**.

**Topic** (above the counts, once you have decks) lets you study **All decks** or any decks you
pick: tap it and tick or untick each deck. Unticking the last one, or ticking them all, goes back to
**All decks**. Review and free practice follow it.

Tap **Start review** (or **Continue review** if you left a session halfway).

### The review screen

At the top: **‹ Home** to leave, the title **Review**, and three numbers: new (blue), learning (red)
and to review (green) cards left.

1. You see the hanzi. Try to remember its pinyin and meaning.
2. Tap **Show answer**. The pinyin and meaning appear (or "No meaning yet" if the word has none).
3. Be honest and tap one of the four buttons:

| Button    | Use it when…                                         |
| --------- | ---------------------------------------------------- |
| **Again** | you did not remember it, or got it wrong.            |
| **Hard**  | you remembered it, but with real effort or doubts.   |
| **Good**  | you remembered it after a normal moment of thinking. |
| **Easy**  | you knew it instantly, without thinking.             |

**Good** should be your most common answer. **Again** brings the card back soon, usually within the same session; the other buttons push it further into the future.

Under each button you see when the card would come back (`10m`, `1d`, `4d`…). The bar at the top
shows how far you are through the session. On a computer, press `Space` or `Enter` to show the
answer, `1`–`4` to rate and `Z` to undo.

### Undo

After each rating a bar shows **Rated …** with an **Undo** button for **5 seconds**. Tap **Undo**
if you pressed the wrong button: the card comes back with its answer hidden. After those seconds
(or when you rate the next card or leave), the rating is saved and can no longer be undone.

### When you finish

- **Session complete** — a summary (cards, new, ratings per button, time). Tap **Done**.
- **Only learning cards are left** — some cards you just learned come back in a few minutes. Stay on the screen and the next one appears when it is due (**Check again** looks right away), or tap **Home** and come back later.
- **Nothing to review right now** — you are done for today.
- **Daily review limit reached (…). Change it in Settings** — see [Settings](#settings).

### Writing cards

Once you have seen a word in review, the app can also ask you to **write** it. Writing cards exist
for words of up to 4 characters that have a meaning (not for words tagged `sentence` or
`morpheme`).

1. The card says **Write the word** and shows the pinyin and meaning.
2. Write the hanzi with your finger in the box below (a grid helps you place it). Use
   **Undo stroke** to remove the last stroke or **Clear** to start again.
3. Tap **Show answer**. The correct hanzi appears above your drawing, which stays as you left it.
4. Compare and rate yourself with **Again / Hard / Good / Easy**, as above.

The app does not check your strokes — you decide whether you got it right. Drawings are never
saved.

## Free practice

**Free practice** on the home screen lets you study as much as you want, **without affecting your
schedule**: nothing is saved.

1. Choose **Recognition** (see the hanzi, recall pinyin and meaning) or **Writing** (see pinyin and
   meaning, write the hanzi). Writing is available once some words have been seen in review.
2. Cards come in random batches of up to 20 from the current topic. **Show answer**, then rate
   yourself; **Again** puts the card at the end of the batch so you see it again.
3. **Finish** (top right) ends the batch at any time.
4. At the end, **Practice finished** shows how you did. Tap **Practice … more** for another batch,
   **Change mode**, or **Done**.

## Words & decks

**Words & decks** on the home screen lists your words. Pick a deck or search by hanzi, pinyin (tone
marks are not needed) or meaning. You can edit a word, delete it, or delete a whole deck (the app
asks first).

## Statistics

**Statistics** on the home screen shows your current and best streak, your retention over the last
30 days, a 12-week activity calendar, how many cards are due over the next 7 days and the words you
find hardest.

## Settings

Tap **Settings** at the bottom of the home screen. Change a value and tap **Save**. **Reset to
defaults** puts back the original values (you still need to tap **Save**). If you leave with
unsaved changes, the app asks **Discard changes?** — **Discard** or **Keep editing**.

| Setting                     | Default | Range  | What it does                                                                                                                                    |
| --------------------------- | ------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desired retention (%)**   | 90      | 70–99  | How likely you should be to remember a card when it comes back. Higher means more frequent reviews; lower means fewer but more forgetting.      |
| **New cards per day**       | 20      | 0–200  | How many cards you see for the first time each day (reading and writing cards together, all decks). 0 = no new cards.                           |
| **Maximum reviews per day** | 200     | 0–9999 | Most review cards per day, all decks. Cards over the limit wait for the next days. 0 = no reviews.                                              |
| **Day cutoff hour**         | 4       | 0–23   | The hour when a new study day starts (so studying at 1 a.m. still counts as the day before). Today's counts and limits restart at the new hour. |

**Appearance** (Light, Dark or System) applies at once.

Settings are **saved on this device only and are not in backups**. If you use two devices, set the
same values on both.

## Backups (read this)

> **Your words and progress exist only on your device.** iOS may delete the data of web
> apps in some situations (for example when the device runs low on storage), and only a backup file can bring it back. Export a backup regularly and keep the file outside the app.

### Export a backup

The **Backup** button on the home screen shows **Last backup: never / today / N days ago**. After 7
days (or if you never made one) the button turns orange with a ⚠ reminder. Tap it to open the
**Backup** screen, where you export, restore and merge backups.

1. On the Backup screen, tap **Export backup**.
2. The app creates a file named like `hanzi-srs-backup-2026-12-01.json` and offers to share or save
   it. Save it somewhere outside the app — a cloud drive, your computer, an email to yourself.
3. If the app shows **Save backup file**, tap it to choose where to keep the file.

The message under the button confirms the result (**Backup saved.**, **Backup downloaded…** or
**Export cancelled. No backup was saved.**).

The backup contains your decks, words, cards and full review history. It does **not** include the
settings or the selected topic.

### Restore a backup (replace everything)

Use this on a new device, or after the app lost its data.

1. Tap **Restore backup…** and choose the `.json` file.
2. Check the summary (when it was created, decks, words, cards, reviews).
3. Read the warning **This replaces ALL data on this device.**, tick **I understand that all data on
   this device will be replaced.**, and tap **Replace all data**.

Everything currently on the device is deleted and replaced by the file's contents. If the file is
not a valid backup, you see **✕ Nothing was restored** and your data is not touched.

### Merge a backup (combine two devices)

**Merge backup…** combines a backup with what is on this device: nothing is replaced, the most
recent changes win, and every review is kept. Use it to keep two devices (for example a phone and a
computer) in step:

1. On device **A**: **Export backup**. Move the file to device **B**.
2. On device **B**: **Merge backup…**, choose the file, check the list under **Changes on this
   device**, tick **I have checked the changes. Merge this backup into the data on this device.**
   and tap **Merge**.
3. On device **B**: **Export backup**. Move the file to device **A**.
4. On device **A**: **Merge backup…** with that file.

Now both devices have the same words and progress. Settings are not synced.

Good to know:

- **Import each CSV on one device only**, then move the words with Merge or Restore. If you import
  the same CSV on both devices, the merge sees two copies of each word and keeps only the more
  recently changed one, even if the other has your progress.
- If the merge would make studied words inactive or hide words, the preview lists them under
  **Check before merging** and asks for an extra tick.
- **Undo a merge:** while the app keeps a copy of the data from before the last merge, the merge
  screen shows **Last merge: …** with **Undo merge…**. It tells you what you would lose (reviews and
  changes made since), then **Undo merge** or **Keep the merged data**. **Save pre-merge copy**
  saves that copy as a file; **Discard undo copy** deletes it to free space. Only the last merge
  can be undone.

## Questions and common problems

**My words disappeared.**
Check that you opened the app from the Home Screen icon, not from Safari (they have separate
data). If the data was really deleted, use **Restore backup…** with your latest backup file.

**"The file is not UTF-8 text…"**
Save the spreadsheet again as **CSV UTF-8** (see [Prepare the CSV file](#1-prepare-the-csv-file))
and import it again. Nothing was imported in the meantime.

**"The first row looks like a word…, not a header."**
Add a header row (`hanzi,pinyin,meaning,tags`) at the top of the file.

**The pinyin of a correct word gets a warning.**
The app's pinyin suggestions do not know every neutral tone; for example 朋友 `péngyou` gets a
warning. If your pinyin is right, ignore the warning — it is kept as you wrote it.

**How do I fix a word's meaning or pinyin?**
Open **Words & decks**, find the word and tap **Edit**. To change many at once, correct your CSV,
import it again into the same deck and tick **Update the changed words** in the preview.

**How do I delete a word or a deck?**
In **Words & decks**. Choose a deck to delete the whole deck.

**Why is "Writing" greyed out in free practice?**
A word needs a meaning, at most 4 characters, and must have been seen at least once in review.

**I only see a few new cards a day.**
That is the **New cards per day** setting (20 by default). Raise it in Settings if you want more.

**I studied at 2 a.m. and it counted for the previous day.**
That is the **Day cutoff hour** (4 a.m. by default). Change it in Settings.

**"The scheduler could not be loaded. Check your connection and reopen the app."**
Connect to the internet, close the app completely and open it again.

**Can I use it on a computer too?**
Yes, in any modern browser. To keep the computer and phone in step, use
[Merge](#merge-a-backup-combine-two-devices) in both directions.

**Is my data sent anywhere?**
Not unless you set up [cloud sync](sync-setup.md), which sends your data to your own Supabase
project. Otherwise your words stay in the browser storage of each device and in the backup files you
choose to save.
