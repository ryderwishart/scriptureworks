import { For, Show, createMemo, createSignal } from 'solid-js';
import { MapPin, Navigation } from 'lucide-solid';
import { Badge, SegmentTabs } from './ui';
import type { EntityEntry } from '../types';

interface GeoPlace {
  name: string;
  lat: number;
  lon: number;
  region: string;
  aliases?: string[];
  summary: string;
}

const BIBLICAL_PLACES: GeoPlace[] = [
  // Holy Land / Levant
  { name: 'Jerusalem', lat: 31.7767, lon: 35.2345, region: 'Judea', aliases: ['Zion', 'Salem'], summary: 'City of David and site of the Temple.' },
  { name: 'Bethlehem', lat: 31.7054, lon: 35.2024, region: 'Judea', summary: 'Birthplace of David and Jesus, 5 miles south of Jerusalem.' },
  { name: 'Bethany', lat: 31.7714, lon: 35.2614, region: 'Judea', summary: 'Village on the eastern slope of the Mount of Olives.' },
  { name: 'Jericho', lat: 31.8667, lon: 35.45, region: 'Jordan Valley', summary: 'Ancient walled city near the Jordan crossing.' },
  { name: 'Hebron', lat: 31.5326, lon: 35.0998, region: 'Judea', aliases: ['Mamre'], summary: 'Patriarchal burial site (Cave of Machpelah) and David’s first capital.' },
  { name: 'Beersheba', lat: 31.2518, lon: 34.7913, region: 'Negev', summary: 'Southern boundary city of ancient Israel.' },
  { name: 'Bethel', lat: 31.9306, lon: 35.2211, region: 'Benjamin', summary: 'Site of Jacob’s ladder vision.' },
  { name: 'Shiloh', lat: 32.0558, lon: 35.2895, region: 'Ephraim', summary: 'First central sanctuary of the Tabernacle in Canaan.' },
  { name: 'Samaria', lat: 32.2764, lon: 35.195, region: 'Samaria', aliases: ['Sebaste'], summary: 'Capital of the Northern Kingdom of Israel.' },
  { name: 'Shechem', lat: 32.2136, lon: 35.2819, region: 'Samaria', aliases: ['Sychar'], summary: 'Covenant valley between Mounts Ebal and Gerizim.' },
  { name: 'Nazareth', lat: 32.6996, lon: 35.3035, region: 'Galilee', summary: 'Childhood hometown of Jesus in Lower Galilee.' },
  { name: 'Cana', lat: 32.7469, lon: 35.3392, region: 'Galilee', summary: 'Site of Jesus’ first sign (John 2).' },
  { name: 'Capernaum', lat: 32.8803, lon: 35.575, region: 'Galilee', summary: 'Center of Jesus’ Galilean ministry on the north shore.' },
  { name: 'Sea of Galilee', lat: 32.823, lon: 35.583, region: 'Galilee', aliases: ['Galilee', 'Gennesaret', 'Tiberias'], summary: 'Freshwater lake central to the Gospel narratives.' },
  { name: 'Bethsaida', lat: 32.91, lon: 35.63, region: 'Galilee', summary: 'Fishing village of Peter, Andrew, and Philip.' },
  { name: 'Caesarea Philippi', lat: 33.248, lon: 35.694, region: 'Upper Galilee', summary: 'Foot of Mount Hermon where Peter confessed Jesus as Messiah.' },
  { name: 'Dan', lat: 33.249, lon: 35.652, region: 'Upper Galilee', summary: 'Northernmost city of ancient Israel.' },
  { name: 'Megiddo', lat: 32.585, lon: 35.184, region: 'Jezreel Valley', aliases: ['Armageddon'], summary: 'Strategic fortress guarding the Via Maris.' },
  { name: 'Caesarea', lat: 32.5, lon: 34.89, region: 'Coastal Plain', aliases: ['Caesarea Maritima'], summary: 'Roman administrative capital and port; Cornelius’s conversion.' },
  { name: 'Joppa', lat: 32.054, lon: 34.751, region: 'Coastal Plain', summary: 'Ancient Mediterranean port (Jonah; Peter’s vision in Acts 10).' },
  { name: 'Gaza', lat: 31.5017, lon: 34.4668, region: 'Philistia', summary: 'Major Philistine city on the road to Egypt.' },
  { name: 'Tyre', lat: 33.2705, lon: 35.2038, region: 'Phoenicia', summary: 'Major Phoenician maritime trade city.' },
  { name: 'Sidon', lat: 33.56, lon: 35.37, region: 'Phoenicia', summary: 'Ancient Phoenician port north of Tyre.' },
  { name: 'Damascus', lat: 33.5138, lon: 36.2765, region: 'Syria', summary: 'Capital of Aram/Syria; site of Paul’s conversion.' },
  { name: 'Jordan River', lat: 32.15, lon: 35.55, region: 'Jordan Valley', aliases: ['Jordan'], summary: 'River linking Galilee to the Dead Sea; site of Jesus’ baptism.' },
  { name: 'Dead Sea', lat: 31.5, lon: 35.5, region: 'Judean Wilderness', aliases: ['Salt Sea', 'Qumran'], summary: 'Lowest elevation on earth; Qumran scrolls discovered on NW shore.' },
  // Mediterranean & Ancient Near East
  { name: 'Antioch', lat: 36.2021, lon: 36.1606, region: 'Syria', summary: 'Sending church for Paul’s missionary journeys; disciples first called Christians.' },
  { name: 'Tarsus', lat: 36.9165, lon: 34.8952, region: 'Cilicia', summary: 'Birthplace of the Apostle Paul.' },
  { name: 'Cyprus', lat: 35.1, lon: 33.4, region: 'Mediterranean', aliases: ['Salamis', 'Paphos'], summary: 'Home of Barnabas; first stop on Paul’s first journey.' },
  { name: 'Iconium', lat: 37.8716, lon: 32.4846, region: 'Galatia', aliases: ['Galatia', 'Lystra', 'Derbe'], summary: 'Central Anatolian cities evangelized by Paul & Barnabas.' },
  { name: 'Ephesus', lat: 37.9497, lon: 27.3639, region: 'Asia Minor', summary: 'Metropolis of Roman Asia; Paul’s 3-year ministry base & Revelation church.' },
  { name: 'Colossae', lat: 37.785, lon: 29.261, region: 'Phrygia', aliases: ['Laodicea', 'Hierapolis'], summary: 'Lycus Valley churches addressed in Colossians & Philemon.' },
  { name: 'Smyrna', lat: 38.4237, lon: 27.1428, region: 'Asia Minor', aliases: ['Pergamum', 'Sardis', 'Philadelphia'], summary: 'Churches of Asia addressed in Revelation 2–3.' },
  { name: 'Patmos', lat: 37.309, lon: 26.547, region: 'Aegean Sea', summary: 'Aegean island where John received the Revelation.' },
  { name: 'Troas', lat: 39.756, lon: 26.156, region: 'Mysia', summary: 'Port where Paul received the Macedonian call.' },
  { name: 'Philippi', lat: 41.013, lon: 24.287, region: 'Macedonia', summary: 'Roman colony; first European church planted by Paul.' },
  { name: 'Thessalonica', lat: 40.6401, lon: 22.9444, region: 'Macedonia', aliases: ['Berea'], summary: 'Capital of Macedonia along the Via Egnatia.' },
  { name: 'Athens', lat: 37.9838, lon: 23.7275, region: 'Achaia', summary: 'Areopagus discourse (Acts 17).' },
  { name: 'Corinth', lat: 37.906, lon: 22.88, region: 'Achaia', aliases: ['Cenchreae'], summary: 'Strategic commercial port; Paul’s 18-month ministry.' },
  { name: 'Crete', lat: 35.24, lon: 24.8, region: 'Mediterranean', summary: 'Island where Titus was left to appoint elders.' },
  { name: 'Malta', lat: 35.9375, lon: 14.3754, region: 'Mediterranean', summary: 'Site of Paul’s shipwreck en route to Rome (Acts 28).' },
  { name: 'Rome', lat: 41.9028, lon: 12.4964, region: 'Italy', summary: 'Imperial capital; destination of Paul’s epistle and final imprisonment.' },
  { name: 'Egypt', lat: 30.0444, lon: 31.2357, region: 'Egypt', aliases: ['Goshen', 'Alexandria', 'Memphis'], summary: 'Land of the Sojourn, Exodus, and Septuagint translation (Alexandria).' },
  { name: 'Mount Sinai', lat: 28.5392, lon: 33.975, region: 'Sinai', aliases: ['Sinai', 'Horeb'], summary: 'Mountain of the Mosaic Covenant.' },
  { name: 'Haran', lat: 36.865, lon: 39.031, region: 'Upper Mesopotamia', summary: 'City where Abraham’s family settled before Canaan.' },
  { name: 'Nineveh', lat: 36.359, lon: 43.153, region: 'Assyria', aliases: ['Assyria'], summary: 'Assyrian capital to which Jonah was sent.' },
  { name: 'Babylon', lat: 32.5364, lon: 44.4208, region: 'Babylonia', aliases: ['Chaldea', 'Shinar'], summary: 'Capital of Nebuchadnezzar’s empire and the Judahite Exile.' },
  { name: 'Ur', lat: 30.9625, lon: 46.1031, region: 'Mesopotamia', summary: 'Ancient Sumerian birthplace of Abram.' },
  { name: 'Susa', lat: 32.189, lon: 48.257, region: 'Persia', aliases: ['Persia'], summary: 'Persian winter capital (Esther, Nehemiah, Daniel).' },
];

interface BiblicalAtlasProps {
  verseEntities: EntityEntry[];
  reference: string;
  onSearchPlace: (name: string) => void;
}

export function BiblicalAtlas(props: BiblicalAtlasProps) {
  const [regionView, setRegionView] = createSignal<'levant' | 'med'>('levant');
  const [selected, setSelected] = createSignal<GeoPlace | null>(null);

  const bounds = () =>
    regionView() === 'levant'
      ? { minLon: 33.4, maxLon: 37.0, minLat: 30.6, maxLat: 34.0 }
      : { minLon: 11.0, maxLon: 49.5, minLat: 27.5, maxLat: 43.0 };

  const project = (lat: number, lon: number) => {
    const b = bounds();
    const x = ((lon - b.minLon) / (b.maxLon - b.minLon)) * 680;
    const y = (1 - (lat - b.minLat) / (b.maxLat - b.minLat)) * 400;
    return { x, y };
  };

  // Match active verse's TIPNR places against geocoded catalog
  const activePlaceNames = createMemo(() => {
    const set = new Set<string>();
    for (const ent of props.verseEntities) {
      const nl = ent.name.toLowerCase();
      for (const p of BIBLICAL_PLACES) {
        if (
          p.name.toLowerCase() === nl ||
          (p.aliases ?? []).some((a) => a.toLowerCase() === nl) ||
          nl.includes(p.name.toLowerCase())
        ) {
          set.add(p.name);
        }
      }
    }
    return set;
  });

  const visiblePlaces = createMemo(() => {
    const b = bounds();
    return BIBLICAL_PLACES.filter(
      (p) => p.lon >= b.minLon && p.lon <= b.maxLon && p.lat >= b.minLat && p.lat <= b.maxLat
    );
  });

  const activePlaceObj = createMemo(() => {
    if (selected()) return selected();
    const activeSet = activePlaceNames();
    return BIBLICAL_PLACES.find((p) => activeSet.has(p.name)) ?? BIBLICAL_PLACES[0];
  });

  // Simplified stylized coastline polylines for Holy Land & Mediterranean
  const coastlinePath = () => {
    const pts =
      regionView() === 'levant'
        ? [
            [30.6, 33.4], [31.2, 34.2], [31.5, 34.45], [32.05, 34.75], [32.5, 34.89],
            [32.82, 34.98], [33.27, 35.2], [33.56, 35.37], [34.0, 35.65],
            [34.0, 37.0], [30.6, 37.0],
          ]
        : [
            [43.0, 11.0], [41.9, 12.5], [40.0, 15.5], [38.0, 15.7], [40.5, 18.0],
            [42.0, 19.3], [39.5, 20.1], [37.9, 22.9], [37.98, 23.7], [40.6, 22.9],
            [41.0, 26.0], [40.0, 26.2], [38.4, 27.1], [36.8, 27.5], [36.5, 32.0],
            [36.9, 34.9], [36.2, 36.1], [33.5, 35.35], [31.5, 34.45], [31.2, 32.3],
            [31.2, 29.9], [32.0, 25.0], [32.5, 15.0], [37.0, 11.0],
          ];
    return pts
      .map(([la, lo], i) => {
        const { x, y } = project(la, lo);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ') + ' Z';
  };

  return (
    <div>
      <div class="gse-toolbar" style={{ 'justify-content': 'space-between' }}>
        <SegmentTabs
          ariaLabel="Map region"
          value={regionView()}
          onChange={setRegionView}
          options={[
            { value: 'levant', label: 'Holy Land (Israel / Judah)' },
            { value: 'med', label: 'Mediterranean & Near East (Paul / OT)' },
          ]}
        />
        <span class="pane-meta">
          {activePlaceNames().size > 0
            ? `${activePlaceNames().size} place(s) linked in ${props.reference}`
            : `Showing ${visiblePlaces().length} biblical sites · Offline Vector Atlas`}
        </span>
      </div>

      <div class="atlas-layout">
        <div class="atlas-map-wrap">
          <svg viewBox="0 0 680 400" class="atlas-svg" role="img" aria-label="Biblical Atlas">
            {/* Calm sea background */}
            <rect width="680" height="400" fill="color-mix(in oklch, var(--semantic-blue) 12%, var(--background))" />
            {/* Landmass */}
            <path
              d={coastlinePath()}
              fill="var(--surface)"
              stroke="color-mix(in oklch, var(--semantic-blue) 35%, var(--border))"
              stroke-width="1.5"
            />
            {/* Jordan River & Galilee / Dead Sea water accents in Levant view */}
            <Show when={regionView() === 'levant'}>
              {(() => {
                const gal = project(32.823, 35.583);
                const dead = project(31.5, 35.5);
                return (
                  <>
                    <line
                      x1={gal.x}
                      y1={gal.y}
                      x2={dead.x}
                      y2={dead.y}
                      stroke="color-mix(in oklch, var(--semantic-blue) 55%, transparent)"
                      stroke-width="2"
                      stroke-dasharray="3 2"
                    />
                    <ellipse cx={gal.x} cy={gal.y} rx="7" ry="11" fill="color-mix(in oklch, var(--semantic-blue) 28%, var(--surface))" />
                    <ellipse cx={dead.x} cy={dead.y} rx="9" ry="26" fill="color-mix(in oklch, var(--semantic-blue) 28%, var(--surface))" />
                  </>
                );
              })()}
            </Show>

            {/* Place Pins */}
            <For each={visiblePlaces()}>
              {(place) => {
                const pt = () => project(place.lat, place.lon);
                const isActive = () => activePlaceNames().has(place.name);
                const isSel = () => activePlaceObj()?.name === place.name;
                return (
                  <g
                    class="atlas-pin"
                    transform={`translate(${pt().x.toFixed(1)}, ${pt().y.toFixed(1)})`}
                    onClick={() => setSelected(place)}
                    style={{ cursor: 'pointer' }}
                  >
                    <Show when={isActive() || isSel()}>
                      <circle
                        r={isActive() ? 10 : 8}
                        fill="color-mix(in oklch, var(--semantic-blue) 22%, transparent)"
                      />
                    </Show>
                    <circle
                      r={isActive() ? 4.8 : isSel() ? 4.5 : 3.2}
                      fill={
                        isActive()
                          ? 'var(--semantic-amber)'
                          : isSel()
                            ? 'var(--semantic-blue)'
                            : 'var(--muted-foreground)'
                      }
                      stroke="var(--surface)"
                      stroke-width="1.2"
                    />
                    <text
                      x="7"
                      y="3"
                      font-size={isActive() || isSel() ? '10.5' : '9'}
                      font-weight={isActive() || isSel() ? '600' : '400'}
                      fill="var(--foreground)"
                      opacity={isActive() || isSel() ? '1' : '0.78'}
                    >
                      {place.name}
                    </text>
                  </g>
                );
              }}
            </For>
          </svg>
        </div>

        <div class="atlas-sidebar">
          <Show when={activePlaceObj()}>
            {(p) => (
              <div class="section-card">
                <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '6px' }}>
                  <strong style={{ display: 'inline-flex', 'align-items': 'center', gap: '5px', 'font-size': '0.92rem' }}>
                    <MapPin size={14} /> {p().name}
                  </strong>
                  <Badge variant="soft">{p().region}</Badge>
                </div>
                <p style={{ margin: '8px 0', 'font-size': '0.8rem', 'line-height': 1.5, color: 'var(--foreground)' }}>
                  {p().summary}
                </p>
                <div class="pane-meta tabular-nums" style={{ 'margin-bottom': '8px' }}>
                  {p().lat.toFixed(3)}°N, {p().lon.toFixed(3)}°E
                </div>
                <button
                  type="button"
                  class="btn btn-xs btn-primary"
                  onClick={() => props.onSearchPlace(p().name)}
                >
                  <Navigation size={11} /> Search “{p().name}” in Bible
                </button>
              </div>
            )}
          </Show>

          <div class="lex-title" style={{ 'margin-top': '10px' }}>Sites on Map</div>
          <div class="atlas-site-chips scroller">
            <For each={visiblePlaces()}>
              {(p) => (
                <button
                  type="button"
                  class={`example-chip ${activePlaceObj()?.name === p.name ? 'chip-on' : ''}`}
                  onClick={() => setSelected(p)}
                >
                  {activePlaceNames().has(p.name) ? '★ ' : ''}
                  {p.name}
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
    </div>
  );
}
