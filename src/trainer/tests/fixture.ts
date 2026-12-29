/** Invented annotations on ordinary legal moves: enough structure to test with, no theory. */
export const STUDY = `[Event "Test Study: Basics: Start"]
[StudyName "Test Study"]
[ChapterName "Basics: Start"]
[Orientation "white"]

{ Intro text } { [%cal Ge2e4] } 1. e4 { Note on e4 } 1... e5 2. Nf3! (2. Qh5?! { Too early } 2... Nc6 3. Bc4) (2. Bc4 { Also good }) 2... Nc6 (2... d6 3. d4) 3. Bc4 { [%csl Gf7] Note on Bc4 } *

[Event "Test Study: Basics: Later position"]
[ChapterName "Basics: Later position"]
[Orientation "white"]
[SetUp "1"]
[FEN "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]

1... Nf6 2. d3 *

[Event "Test Study: Basics: Other choice"]
[ChapterName "Basics: Other choice"]
[Orientation "white"]
[SetUp "1"]
[FEN "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1"]

1... Nf6 2. O-O *

[Event "Test Study: Advanced: From the other side"]
[ChapterName "Advanced: From the other side"]
[Orientation "black"]

1. d4 d5 *

[Event "Test Study: Advanced: Null move"]
[ChapterName "Advanced: Null move"]
[Orientation "white"]

1. e4 -- 2. d4 *
`;
