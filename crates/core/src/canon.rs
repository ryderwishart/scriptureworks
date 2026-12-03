use serde::{Deserialize, Serialize};

/// Canonical 66-book Protestant/Standard IDs (1..=66) plus room up to 127 for Deuterocanon & extra-biblical.
/// Packed VerseId layout (u32):
///   bits 31..25 (7 bits):  book (1..=127)
///   bits 24..16 (9 bits):  chapter (0..=511)
///   bits 15..7  (9 bits):  verse (0..=511)
///   bits 6..0   (7 bits):  subverse / flags (0 = standard)
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct VerseId(pub u32);

impl VerseId {
    #[inline]
    pub const fn new(book: u8, chapter: u16, verse: u16) -> Self {
        let b = (book as u32 & 0x7F) << 25;
        let c = (chapter as u32 & 0x1FF) << 16;
        let v = (verse as u32 & 0x1FF) << 7;
        Self(b | c | v)
    }

    #[inline]
    pub const fn book(self) -> u8 {
        ((self.0 >> 25) & 0x7F) as u8
    }

    #[inline]
    pub const fn chapter(self) -> u16 {
        ((self.0 >> 16) & 0x1FF) as u16
    }

    #[inline]
    pub const fn verse(self) -> u16 {
        ((self.0 >> 7) & 0x1FF) as u16
    }

    #[inline]
    pub const fn raw(self) -> u32 {
        self.0
    }

    pub fn format_short(self) -> String {
        let abbr = book_usfm(self.book()).unwrap_or("???");
        format!("{} {}:{}", abbr, self.chapter(), self.verse())
    }

    pub fn format_display(self) -> String {
        let name = book_name(self.book()).unwrap_or("Unknown");
        format!("{} {}:{}", name, self.chapter(), self.verse())
    }
}

#[derive(Debug, Clone, Copy)]
pub struct BookInfo {
    pub id: u8,
    pub usfm: &'static str,
    pub bw_abbr: &'static str,
    pub name: &'static str,
    pub is_nt: bool,
    pub aliases: &'static [&'static str],
}

pub const BOOKS: &[BookInfo] = &[
    BookInfo { id: 1, usfm: "GEN", bw_abbr: "Gen", name: "Genesis", is_nt: false, aliases: &["gen", "ge", "gn", "genesis"] },
    BookInfo { id: 2, usfm: "EXO", bw_abbr: "Exo", name: "Exodus", is_nt: false, aliases: &["exo", "ex", "exod", "exodus"] },
    BookInfo { id: 3, usfm: "LEV", bw_abbr: "Lev", name: "Leviticus", is_nt: false, aliases: &["lev", "le", "lv", "leviticus"] },
    BookInfo { id: 4, usfm: "NUM", bw_abbr: "Num", name: "Numbers", is_nt: false, aliases: &["num", "nu", "nm", "nb", "numbers"] },
    BookInfo { id: 5, usfm: "DEU", bw_abbr: "Deu", name: "Deuteronomy", is_nt: false, aliases: &["deu", "dt", "deut", "deuteronomy"] },
    BookInfo { id: 6, usfm: "JOS", bw_abbr: "Jos", name: "Joshua", is_nt: false, aliases: &["jos", "josh", "joshua"] },
    BookInfo { id: 7, usfm: "JDG", bw_abbr: "Jdg", name: "Judges", is_nt: false, aliases: &["jdg", "judg", "jg", "judges"] },
    BookInfo { id: 8, usfm: "RUT", bw_abbr: "Rut", name: "Ruth", is_nt: false, aliases: &["rut", "ru", "ruth"] },
    BookInfo { id: 9, usfm: "1SA", bw_abbr: "1Sa", name: "1 Samuel", is_nt: false, aliases: &["1sa", "1sam", "1sm", "1samuel"] },
    BookInfo { id: 10, usfm: "2SA", bw_abbr: "2Sa", name: "2 Samuel", is_nt: false, aliases: &["2sa", "2sam", "2sm", "2samuel"] },
    BookInfo { id: 11, usfm: "1KI", bw_abbr: "1Ki", name: "1 Kings", is_nt: false, aliases: &["1ki", "1kgs", "1kg", "1kings"] },
    BookInfo { id: 12, usfm: "2KI", bw_abbr: "2Ki", name: "2 Kings", is_nt: false, aliases: &["2ki", "2kgs", "2kg", "2kings"] },
    BookInfo { id: 13, usfm: "1CH", bw_abbr: "1Ch", name: "1 Chronicles", is_nt: false, aliases: &["1ch", "1chr", "1chron", "1chronicles"] },
    BookInfo { id: 14, usfm: "2CH", bw_abbr: "2Ch", name: "2 Chronicles", is_nt: false, aliases: &["2ch", "2chr", "2chron", "2chronicles"] },
    BookInfo { id: 15, usfm: "EZR", bw_abbr: "Ezr", name: "Ezra", is_nt: false, aliases: &["ezr", "ezra"] },
    BookInfo { id: 16, usfm: "NEH", bw_abbr: "Neh", name: "Nehemiah", is_nt: false, aliases: &["neh", "ne", "nehemiah"] },
    BookInfo { id: 17, usfm: "EST", bw_abbr: "Est", name: "Esther", is_nt: false, aliases: &["est", "esth", "esther"] },
    BookInfo { id: 18, usfm: "JOB", bw_abbr: "Job", name: "Job", is_nt: false, aliases: &["job", "jb"] },
    BookInfo { id: 19, usfm: "PSA", bw_abbr: "Psa", name: "Psalms", is_nt: false, aliases: &["psa", "ps", "pss", "psalm", "psalms"] },
    BookInfo { id: 20, usfm: "PRO", bw_abbr: "Pro", name: "Proverbs", is_nt: false, aliases: &["pro", "pr", "prov", "proverbs"] },
    BookInfo { id: 21, usfm: "ECC", bw_abbr: "Ecc", name: "Ecclesiastes", is_nt: false, aliases: &["ecc", "ec", "eccl", "qoh", "ecclesiastes"] },
    BookInfo { id: 22, usfm: "SNG", bw_abbr: "Sol", name: "Song of Solomon", is_nt: false, aliases: &["sng", "sol", "sos", "song", "cant", "songofsolomon"] },
    BookInfo { id: 23, usfm: "ISA", bw_abbr: "Isa", name: "Isaiah", is_nt: false, aliases: &["isa", "is", "isaiah"] },
    BookInfo { id: 24, usfm: "JER", bw_abbr: "Jer", name: "Jeremiah", is_nt: false, aliases: &["jer", "je", "jr", "jeremiah"] },
    BookInfo { id: 25, usfm: "LAM", bw_abbr: "Lam", name: "Lamentations", is_nt: false, aliases: &["lam", "la", "lamentations"] },
    BookInfo { id: 26, usfm: "EZK", bw_abbr: "Eze", name: "Ezekiel", is_nt: false, aliases: &["ezk", "eze", "ezek", "ezekiel"] },
    BookInfo { id: 27, usfm: "DAN", bw_abbr: "Dan", name: "Daniel", is_nt: false, aliases: &["dan", "da", "dn", "daniel"] },
    BookInfo { id: 28, usfm: "HOS", bw_abbr: "Hos", name: "Hosea", is_nt: false, aliases: &["hos", "ho", "hosea"] },
    BookInfo { id: 29, usfm: "JOL", bw_abbr: "Joe", name: "Joel", is_nt: false, aliases: &["jol", "joe", "jl", "joel"] },
    BookInfo { id: 30, usfm: "AMO", bw_abbr: "Amo", name: "Amos", is_nt: false, aliases: &["amo", "am", "amos"] },
    BookInfo { id: 31, usfm: "OBA", bw_abbr: "Oba", name: "Obadiah", is_nt: false, aliases: &["oba", "ob", "obad", "obadiah"] },
    BookInfo { id: 32, usfm: "JON", bw_abbr: "Jon", name: "Jonah", is_nt: false, aliases: &["jon", "jnh", "jonah"] },
    BookInfo { id: 33, usfm: "MIC", bw_abbr: "Mic", name: "Micah", is_nt: false, aliases: &["mic", "mi", "micah"] },
    BookInfo { id: 34, usfm: "NAM", bw_abbr: "Nah", name: "Nahum", is_nt: false, aliases: &["nam", "nah", "na", "nahum"] },
    BookInfo { id: 35, usfm: "HAB", bw_abbr: "Hab", name: "Habakkuk", is_nt: false, aliases: &["hab", "hb", "habakkuk"] },
    BookInfo { id: 36, usfm: "ZEP", bw_abbr: "Zep", name: "Zephaniah", is_nt: false, aliases: &["zep", "zeph", "zp", "zephaniah"] },
    BookInfo { id: 37, usfm: "HAG", bw_abbr: "Hag", name: "Haggai", is_nt: false, aliases: &["hag", "hg", "haggai"] },
    BookInfo { id: 38, usfm: "ZEC", bw_abbr: "Zec", name: "Zechariah", is_nt: false, aliases: &["zec", "zech", "zc", "zechariah"] },
    BookInfo { id: 39, usfm: "MAL", bw_abbr: "Mal", name: "Malachi", is_nt: false, aliases: &["mal", "ml", "malachi"] },
    BookInfo { id: 40, usfm: "MAT", bw_abbr: "Mat", name: "Matthew", is_nt: true, aliases: &["mat", "mt", "matt", "matthew"] },
    BookInfo { id: 41, usfm: "MRK", bw_abbr: "Mar", name: "Mark", is_nt: true, aliases: &["mrk", "mk", "mar", "mark"] },
    BookInfo { id: 42, usfm: "LUK", bw_abbr: "Luk", name: "Luke", is_nt: true, aliases: &["luk", "lk", "lu", "luke"] },
    BookInfo { id: 43, usfm: "JHN", bw_abbr: "Joh", name: "John", is_nt: true, aliases: &["jhn", "jn", "joh", "john"] },
    BookInfo { id: 44, usfm: "ACT", bw_abbr: "Act", name: "Acts", is_nt: true, aliases: &["act", "ac", "acts"] },
    BookInfo { id: 45, usfm: "ROM", bw_abbr: "Rom", name: "Romans", is_nt: true, aliases: &["rom", "ro", "rm", "romans"] },
    BookInfo { id: 46, usfm: "1CO", bw_abbr: "1Co", name: "1 Corinthians", is_nt: true, aliases: &["1co", "1cor", "1corinthians"] },
    BookInfo { id: 47, usfm: "2CO", bw_abbr: "2Co", name: "2 Corinthians", is_nt: true, aliases: &["2co", "2cor", "2corinthians"] },
    BookInfo { id: 48, usfm: "GAL", bw_abbr: "Gal", name: "Galatians", is_nt: true, aliases: &["gal", "ga", "galatians"] },
    BookInfo { id: 49, usfm: "EPH", bw_abbr: "Eph", name: "Ephesians", is_nt: true, aliases: &["eph", "ep", "ephesians"] },
    BookInfo { id: 50, usfm: "PHP", bw_abbr: "Phi", name: "Philippians", is_nt: true, aliases: &["php", "phi", "phil", "philippians"] },
    BookInfo { id: 51, usfm: "COL", bw_abbr: "Col", name: "Colossians", is_nt: true, aliases: &["col", "co", "colossians"] },
    BookInfo { id: 52, usfm: "1TH", bw_abbr: "1Th", name: "1 Thessalonians", is_nt: true, aliases: &["1th", "1thes", "1thess", "1thessalonians"] },
    BookInfo { id: 53, usfm: "2TH", bw_abbr: "2Th", name: "2 Thessalonians", is_nt: true, aliases: &["2th", "2thes", "2thess", "2thessalonians"] },
    BookInfo { id: 54, usfm: "1TI", bw_abbr: "1Ti", name: "1 Timothy", is_nt: true, aliases: &["1ti", "1tim", "1timothy"] },
    BookInfo { id: 55, usfm: "2TI", bw_abbr: "2Ti", name: "2 Timothy", is_nt: true, aliases: &["2ti", "2tim", "2timothy"] },
    BookInfo { id: 56, usfm: "TIT", bw_abbr: "Tit", name: "Titus", is_nt: true, aliases: &["tit", "ti", "titus"] },
    BookInfo { id: 57, usfm: "PHM", bw_abbr: "Phm", name: "Philemon", is_nt: true, aliases: &["phm", "phlm", "philemon"] },
    BookInfo { id: 58, usfm: "HEB", bw_abbr: "Heb", name: "Hebrews", is_nt: true, aliases: &["heb", "he", "hebrews"] },
    BookInfo { id: 59, usfm: "JAS", bw_abbr: "Jam", name: "James", is_nt: true, aliases: &["jas", "jam", "jm", "james"] },
    BookInfo { id: 60, usfm: "1PE", bw_abbr: "1Pe", name: "1 Peter", is_nt: true, aliases: &["1pe", "1pt", "1pet", "1peter"] },
    BookInfo { id: 61, usfm: "2PE", bw_abbr: "2Pe", name: "2 Peter", is_nt: true, aliases: &["2pe", "2pt", "2pet", "2peter"] },
    BookInfo { id: 62, usfm: "1JN", bw_abbr: "1Jo", name: "1 John", is_nt: true, aliases: &["1jn", "1jo", "1jhn", "1john"] },
    BookInfo { id: 63, usfm: "2JN", bw_abbr: "2Jo", name: "2 John", is_nt: true, aliases: &["2jn", "2jo", "2jhn", "2john"] },
    BookInfo { id: 64, usfm: "3JN", bw_abbr: "3Jo", name: "3 John", is_nt: true, aliases: &["3jn", "3jo", "3jhn", "3john"] },
    BookInfo { id: 65, usfm: "JUD", bw_abbr: "Jud", name: "Jude", is_nt: true, aliases: &["jud", "jde", "jude"] },
    BookInfo { id: 66, usfm: "REV", bw_abbr: "Rev", name: "Revelation", is_nt: true, aliases: &["rev", "re", "rv", "apoc", "revelation"] },
];

pub fn parse_book(s: &str) -> Option<u8> {
    let cleaned: String = s
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if cleaned.is_empty() {
        return None;
    }
    for b in BOOKS {
        if b.usfm.eq_ignore_ascii_case(&cleaned)
            || b.bw_abbr.eq_ignore_ascii_case(&cleaned)
            || b.aliases.iter().any(|&a| a == cleaned)
        {
            return Some(b.id);
        }
    }
    None
}

pub fn book_usfm(id: u8) -> Option<&'static str> {
    BOOKS.get((id.wrapping_sub(1)) as usize).map(|b| b.usfm)
}

pub fn book_bw_abbr(id: u8) -> Option<&'static str> {
    BOOKS.get((id.wrapping_sub(1)) as usize).map(|b| b.bw_abbr)
}

pub fn book_name(id: u8) -> Option<&'static str> {
    BOOKS.get((id.wrapping_sub(1)) as usize).map(|b| b.name)
}

/// Parses references like "jn 3:16", "1co 13:4", "rom 8", "MAT 1:1", "gen 1.1"
pub fn parse_reference(input: &str) -> Option<VerseId> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Split leading book token (handling "1 co 13:4" or "1co 13:4")
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    if parts.is_empty() {
        return None;
    }
    let (book_str, rest_parts) = if parts.len() >= 2
        && matches!(parts[0], "1" | "2" | "3")
    {
        (format!("{}{}", parts[0], parts[1]), &parts[2..])
    } else {
        (parts[0].to_string(), &parts[1..])
    };

    let book = parse_book(&book_str)?;
    if rest_parts.is_empty() {
        return Some(VerseId::new(book, 1, 1));
    }

    let cv = rest_parts.join(" ");
    let mut nums = cv
        .split(|c: char| c == ':' || c == '.' || c == ' ' || c == ',')
        .filter(|s| !s.is_empty());
    let chap: u16 = nums.next()?.parse().ok()?;
    let verse: u16 = match nums.next() {
        Some(v) => v.parse().ok()?,
        None => 1,
    };
    if chap == 0 || chap > 511 || verse > 511 {
        return None;
    }
    Some(VerseId::new(book, chap, verse))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_verse_id_roundtrip_and_order() {
        let g11 = VerseId::new(1, 1, 1);
        let j316 = VerseId::new(43, 3, 16);
        let r22 = VerseId::new(66, 22, 21);
        assert!(g11 < j316 && j316 < r22);
        assert_eq!(j316.book(), 43);
        assert_eq!(j316.chapter(), 3);
        assert_eq!(j316.verse(), 16);
        assert_eq!(j316.format_short(), "JHN 3:16");
    }

    #[test]
    fn test_parse_reference() {
        assert_eq!(parse_reference("jn 3:16"), Some(VerseId::new(43, 3, 16)));
        assert_eq!(parse_reference("1 co 13:4"), Some(VerseId::new(46, 13, 4)));
        assert_eq!(parse_reference("1co 13"), Some(VerseId::new(46, 13, 1)));
        assert_eq!(parse_reference("rom"), Some(VerseId::new(45, 1, 1)));
        assert_eq!(parse_reference("psa 23.1"), Some(VerseId::new(19, 23, 1)));
        assert_eq!(parse_reference("notabook 1:1"), None);
    }
}
