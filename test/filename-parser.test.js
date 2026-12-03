const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFilename, cleanStoredName, normalizeTitle } = require('../renderer/filename-parser');

// [filename, name, year, season, episode]
const FILES = [
  // Movies: scene / P2P naming
  ['Street.Fighter.2026.1080p.WEBRip.10Bit.DDP5.1.x265-NeoNoir.mkv', 'Street Fighter', 2026, null, null],
  ['Thunderbolts.2025.1080p.WEBRip.DDP5.1.x265-NeoNoir.mkv',         'Thunderbolts', 2025, null, null],
  ['Spider-Man.Brand.New.Day.2026.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX.mkv', 'Spider-Man Brand New Day', 2026, null, null],
  ['Minions.And.Monsters.2026.1080p.WEB-DL.DDP5.1.10bits.x265-Rapta.mkv', 'Minions And Monsters', 2026, null, null],
  ['Some.Movie.2025.1080p.WEB-DL.DD+5.1.H.264-GROUP.mkv',              'Some Movie', 2025, null, null],
  ['Avatar.Fire.and.Ash.2025.2160p.UHD.BluRay.REMUX.HDR.HEVC.TrueHD.7.1.Atmos-FGT.mkv', 'Avatar Fire and Ash', 2025, null, null],
  ['Movie.Title.EXTENDED.1080p.BluRay.x264-GROUP.mkv',                 'Movie Title', null, null, null],
  ['Movie.Title.Extended.Cut.2019.1080p.BluRay.x264.mkv',              'Movie Title', 2019, null, null],
  ['Movie Title 2024 1080p WEB H264-GROUP.mkv',                        'Movie Title', 2024, null, null],
  ['movie.title.2019.720p.web.h264.mkv',                               'Movie Title', 2019, null, null],
  ['the.lord.of.the.rings.the.fellowship.of.the.ring.2001.1080p.mkv',  'The Lord of the Rings the Fellowship of the Ring', 2001, null, null],
  // Movies: tidy naming
  ['Street Fighter (2026).mkv',                                        'Street Fighter', 2026, null, null],
  ['Street Fighter (2026) [1080p] [WEBRip] [5.1] [YTS.MX].mp4',        'Street Fighter', 2026, null, null],
  ['Street Fighter.mkv',                                               'Street Fighter', null, null, null],
  ['www.YTS.MX - Street.Fighter.2026.720p.mp4',                        'Street Fighter', 2026, null, null],
  ['C:\\Videos\\Movies\\Street.Fighter.2026.1080p.mkv',               'Street Fighter', 2026, null, null],
  // Numbers and years inside titles
  ['1917.2019.1080p.BluRay.x264.mkv',                                  '1917', 2019, null, null],
  ['2012.2009.1080p.BluRay.mkv',                                       '2012', 2009, null, null],
  ['Blade.Runner.2049.2017.1080p.mkv',                                 'Blade Runner 2049', 2017, null, null],
  ['Blade.Runner.2049.1080p.BluRay.mkv',                               'Blade Runner 2049', null, null, null],
  ['Wonder.Woman.1984.2020.1080p.mkv',                                 'Wonder Woman 1984', 2020, null, null],
  ['Apollo.13.1995.1080p.mkv',                                         'Apollo 13', 1995, null, null],
  ['21.Jump.Street.2012.720p.mkv',                                     '21 Jump Street', 2012, null, null],
  ['Kill.Bill.Vol.1.2003.1080p.BluRay.mkv',                            'Kill Bill Vol 1', 2003, null, null],
  // Release words that are also title words
  ['Charlottes.Web.2006.1080p.BluRay.x264.mkv',                        'Charlottes Web', 2006, null, null],
  ['Uncut.Gems.2019.1080p.WEBRip.mkv',                                 'Uncut Gems', 2019, null, null],
  ['Mr.Hollands.Opus.1995.1080p.mkv',                                  'Mr Hollands Opus', 1995, null, null],
  ['The.Italian.Job.2003.1080p.mkv',                                   'The Italian Job', 2003, null, null],
  ['Dual.2022.1080p.WEBRip.mkv',                                       'Dual', 2022, null, null],
  ['Us.2019.1080p.BluRay.mkv',                                         'Us', 2019, null, null],
  // Acronyms (the old cleaner deleted all-caps words)
  ['S.W.A.T.2017.S08E01.1080p.WEB.h264.mkv',                           'S.W.A.T.', 2017, 8, 1],
  ['NCIS.S22E05.1080p.WEB.h264-ETHEL.mkv',                             'NCIS', null, 22, 5],
  ['FBI.Most.Wanted.S06E01.720p.HDTV.x264.mkv',                        'FBI Most Wanted', null, 6, 1],
  ['E.T.the.Extra-Terrestrial.1982.1080p.mkv',                         'E.T. the Extra-Terrestrial', 1982, null, null],
  // TV episodes
  ['The.Office.US.S02E05.720p.HDTV.x264-GROUP.mkv',                    'The Office', null, 2, 5],
  ['This.Is.Us.S01E01.1080p.mkv',                                      'This Is Us', null, 1, 1],
  ['Doctor.Who.2005.S01E01.Rose.1080p.mkv',                            'Doctor Who', 2005, 1, 1],
  ['Game.of.Thrones.S08E06.The.Iron.Throne.1080p.AMZN.WEB-DL.DDP5.1.H.264-GoT.mkv', 'Game of Thrones', null, 8, 6],
  ['Rick.and.Morty.S08E01.1080p.WEB.H264-SuccessfulCrab.mkv',          'Rick and Morty', null, 8, 1],
  ['Daredevil.Born.Again.S01E01.1080p.mkv',                            'Daredevil Born Again', null, 1, 1],
  ['Show Name S01 E05.mkv',                                            'Show Name', null, 1, 5],
  ['Show.Name.1x05.HDTV.mkv',                                          'Show Name', null, 1, 5],
  ['Show Name Season 2 Episode 7.mp4',                                 'Show Name', null, 2, 7],
  ['Show Name Episode 12.mp4',                                         'Show Name', null, null, 12],
  ['the.office.s01e01.mkv',                                            'The Office', null, 1, 1],
  // Anime
  ['[SubsPlease] Sousou no Frieren - 13 (1080p) [A1B2C3D4].mkv',       'Sousou no Frieren', null, null, 13],
  ['[Erai-raws] One Piece - 1089 [1080p][Multiple Subtitle].mkv',      'One Piece', null, null, 1089],
  ['[SubsPlease] Re Zero kara Hajimeru Isekai Seikatsu - 51 (1080p).mkv', 'Re Zero kara Hajimeru Isekai Seikatsu', null, null, 51],
  ['[Judas] Jujutsu Kaisen - S01E05 [1080p][HEVC x265 10bit][Multi-Subs].mkv', 'Jujutsu Kaisen', null, 1, 5],
  ['[Group] Shingeki no Kyojin S2 - 05 [1080p].mkv',                   'Shingeki no Kyojin', null, 2, 5],
  ['Frieren - Beyond Journey\'s End - 01.mkv',                         'Frieren - Beyond Journey\'s End', null, null, 1],
  ['Gachiakuta - 013v2 [1080p].mkv',                                   'Gachiakuta', null, null, 13],
  ['[Group] Title [07][1080p].mkv',                                    'Title', null, null, 7],
  ['Frieren.Beyond.Journeys.End.S01E13.1080p.CR.WEB-DL.AAC2.0.H.264-VARYG.mkv', 'Frieren Beyond Journeys End', null, 1, 13],
  // A spaced dash followed by a year is not an episode
  ['Movie Title - 2019 - 1080p.mkv',                                   'Movie Title', 2019, null, null],
];

for (const [file, name, year, season, episode] of FILES) {
  test(`parseFilename: ${file}`, () => {
    assert.deepEqual(parseFilename(file), { name, year, season, episode });
  });
}

// [stored name, cleaned]
const STORED = [
  ['Street Fighter 10Bit 1 -NeoNoir',         'Street Fighter'],
  ['Thunderbolts 1 -NeoNoir',                 'Thunderbolts'],
  ['Minions And Monsters 1 10bits -Rapta',    'Minions And Monsters'],
  ['Some Movie +5 1 -',                       'Some Movie'],
  ['Some Movie H 264 -Group',                 'Some Movie'],
  ['Toy Story 4 -NeoNoir',                    'Toy Story 4'],
  ['Malcolm X 1 -',                           'Malcolm X'],
  ['Kill Bill Vol 1 -',                       'Kill Bill Vol 1'],
  // Typed names are left alone
  ['Kill Bill Vol 1',                         'Kill Bill Vol 1'],
  ['Wonder Woman 1984',                       'Wonder Woman 1984'],
  ['Scary Movie (2026)',                      'Scary Movie (2026)'],
  ['Daredevil - Born Again',                  'Daredevil - Born Again'],
  ['Avatar Aang- The Last Airbender',         'Avatar Aang- The Last Airbender'],
  ["Frieren - Beyond Journey's End",          "Frieren - Beyond Journey's End"],
  ['Spider-Man Brand New Day',                'Spider-Man Brand New Day'],
  ['Bungo Stray Dogs Wan!',                   'Bungo Stray Dogs Wan!'],
  ['-The End Of Adventure',                   '-The End Of Adventure'],
  ['',                                        ''],
];

for (const [stored, cleaned] of STORED) {
  test(`cleanStoredName: ${JSON.stringify(stored)}`, () => {
    assert.equal(cleanStoredName(stored), cleaned);
  });
}

test('cleanStoredName passes non-strings through', () => {
  assert.equal(cleanStoredName(null), null);
});

test('normalizeTitle ignores case, accents, punctuation and a (year) suffix', () => {
  assert.equal(normalizeTitle('Thunderbolts*'), normalizeTitle('Thunderbolts'));
  assert.equal(normalizeTitle('Daredevil - Born Again'), normalizeTitle('Daredevil Born Again'));
  assert.equal(normalizeTitle('Scary Movie (2026)'), normalizeTitle('Scary Movie'));
  assert.equal(normalizeTitle('Shōgun'), normalizeTitle('Shogun'));
  assert.equal(normalizeTitle("Ocean's Eleven"), normalizeTitle('Oceans Eleven'));
  assert.equal(normalizeTitle('Fast & Furious'), normalizeTitle('Fast and Furious'));
  assert.notEqual(normalizeTitle('Alien'), normalizeTitle('Alien Romulus'));
});
