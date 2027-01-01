// Invented data for the UI preview. Every person, phone number, organisation,
// vehicle and place name here is fictional. Times are relative to `now`, so
// "today" views always have something in them.
import { MOCK_URL, officerId } from './personas.mjs'

const KIND = {}
const uuid = (kind, n) => {
  KIND[kind] ??= Object.keys(KIND).length + 1
  return `${String(KIND[kind]).padStart(4, '0')}fee0-0000-4000-8000-${String(n).padStart(12, '0')}`
}
const phone = n => `0800 000 ${String(n).padStart(4, '0')}`
export const publicImage = (bucket, name) => `${MOCK_URL}/storage/v1/object/public/${bucket}/${name}`

export const UNITS = [
  ['alpha', 'Alpha Oscar', 'Airport reception and aviation operations', 'violet'],
  ['command', 'Command', 'Central operational oversight', 'orange'],
  ['compliance', 'Compliance Oscar', 'Standards, awards, bonding and internal events', 'emerald'],
  ['echo', 'Echo Oscar', 'Sound, projection and equipment', 'slate'],
  ['november_den', 'November (Den)', 'VIP hospitality, Den lounges, menus, vendors and guest service', 'orange'],
  ['november_nest', 'November Oscar — Nest', 'Accommodation and guest-room operations', 'sky'],
  ['serial', 'Serial Oscar', 'Social media and press coverage', 'pink'],
  ['tango', 'Tango Oscar', 'Fleet, drivers and ground transport', 'amber'],
  ['training', 'Training Unit', 'Recruitment, learning and member development', 'blue'],
  ['victor', 'Victor Oscar', 'Venue, seating and guest reception operations', 'rose'],
  ['welfare', 'Welfare Oscar', 'Prayer, celebrations and member care', 'fuchsia'],
]

// n, name, role, oscar label, team, gender, [unit, level], photo?, online minutes ago (null = offline)
const OFFICERS = [
  [1, 'Morenike Ashgrove', 'super_admin', 'Command', 'executive', 'female', ['command', 'head'], true, 0],
  [2, 'Tobenna Quillfeather', 'captain', 'Command', 'executive', 'male', ['command', 'head'], true, 1],
  [3, 'Damilola Fernwick', 'delta_oscar', 'Alpha Oscar', 'swift', 'male', ['alpha', 'member'], true, 0],
  [4, 'Ngozi Marrowby', 'head_noscar_den', 'November (Den)', 'strength', 'female', ['november_den', 'head'], true, 2],
  [5, 'Ibrahim Castellane', 'head_tango_oscar', 'Tango Oscar', 'wisdom', 'male', ['tango', 'head'], true, 3],
  [6, 'Simisola Reedwater', 'viewer', 'Victor Oscar', 'wisdom', 'female', ['victor', 'member'], true, 4],
  [7, 'Oluwadamilare Thistlewood-Bankole', 'head_of_command', 'Command', 'swift', 'male', ['command', 'head'], true, 6],
  [8, 'Zainab Holloway', 'head_alpha_oscar', 'Alpha Oscar', 'strength', 'female', ['alpha', 'head'], true, 1],
  [9, 'Kelechi Brambleton', 'alpha_oscar', 'Alpha Oscar', 'swift', 'male', ['alpha', 'member'], false, 9],
  [10, 'Adaugo Winterbourne', 'head_victor_oscar', 'Victor Oscar', 'wisdom', 'female', ['victor', 'head'], true, 2],
  [11, 'Femi Larkspur', 'victor_oscar', 'Victor Oscar', 'strength', 'male', ['victor', 'sub_lead'], true, null],
  [12, 'Halima Underhill', 'head_noscar_nest', 'November (Nest)', 'swift', 'female', ['november_nest', 'head'], true, 5],
  [13, 'Chukwuemeka Pennyroyal', 'noscar_nest', 'November (Nest)', 'wisdom', 'male', ['november_nest', 'member'], false, null],
  [14, 'Bisola Nightingale', 'noscar_den', 'November (Den)', 'strength', 'female', ['november_den', 'sub_lead'], true, 3],
  [15, 'Tariq Oldcastle', 'noscar_den', 'November (Den)', 'swift', 'male', ['november_den', 'member'], false, 14],
  [16, 'Ebun Saltmarsh', 'noscar_den', 'November (Den)', 'wisdom', 'female', ['november_den', 'member'], true, null],
  [17, 'Yusuf Greywacke', 'tango_oscar', 'Tango Oscar', 'strength', 'male', ['tango', 'member'], false, 2],
  [18, 'Ifeoma Candlewick', 'tango_oscar', 'Tango Oscar', 'swift', 'female', ['tango', 'sub_lead'], true, 7],
  [19, 'Segun Applethwaite', 'delta_oscar', 'Tango Oscar', 'wisdom', 'male', ['tango', 'member'], true, 0],
  [20, 'Amara Foxglove', 'delta_oscar', 'Victor Oscar', 'strength', 'female', ['victor', 'member'], true, 1],
  [21, 'Obinna Mistlethwaite', 'delta_oscar', 'November (Nest)', 'swift', 'male', ['november_nest', 'member'], false, 3],
  [22, 'Rukayat Silverstream', 'head_serial_oscar', 'Serial Oscar', 'wisdom', 'female', ['serial', 'head'], true, 8],
  [23, 'Dele Hawthorne', 'serial_oscar', 'Serial Oscar', 'strength', 'male', ['serial', 'member'], false, null],
  [24, 'Patience Goldenrod', 'head_compliance_oscar', 'Compliance Oscar', 'swift', 'female', ['compliance', 'head'], true, 11],
  [25, 'Musa Ironbridge', 'compliance_oscar', 'Compliance Oscar', 'wisdom', 'male', ['compliance', 'member'], false, null],
  [26, 'Yetunde Clearwater', 'head_welfare_oscar', 'Welfare Oscar', 'strength', 'female', ['welfare', 'head'], true, 2],
  [27, 'Chidi Rowanoak', 'welfare_oscar', 'Welfare Oscar', 'swift', 'male', ['welfare', 'member'], false, null],
  [28, 'Folake Stonehaven', 'viewer', 'Training Oscar', 'wisdom', 'female', ['training', 'head'], true, 4],
  [29, 'Emeka Birchfield', 'viewer', 'Training Oscar', 'strength', 'male', ['training', 'member'], false, null],
  [30, 'Aisha Meadowsweet', 'command', 'Command', 'swift', 'female', ['command', 'member'], true, 1],
]
const PENDING = [
  [41, 'Gbenga Moorcroft', 'Tango Oscar', 'swift'], [42, 'Nkechi Primrose', 'November (Den)', 'wisdom'], [43, 'Hauwa Silverbirch', 'Alpha Oscar', 'strength'],
]

export function buildFixtures(now = Date.now()) {
  const at = minutes => new Date(now + minutes * 60_000).toISOString()
  const lagosDay = offset => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date(now + offset * 86_400_000))
  const on = (offset, time) => new Date(`${lagosDay(offset)}T${time}:00+01:00`).toISOString()
  const HOUR = 60, DAY = 1440
  const year = new Date(now).getFullYear()
  const u = officerId
  const T = {}
  const name = n => OFFICERS.find(o => o[0] === n)?.[1] ?? 'Officer'

  // ── People and units ─────────────────────────────────────────────────────
  T.units = UNITS.map(([slug, label, description, accent], i) => ({ id: uuid('unit', i + 1), slug, name: label, description, accent, is_active: true, created_at: at(-300 * DAY), updated_at: at(-20 * DAY) }))
  const unit = slug => T.units.find(row => row.slug === slug).id

  const TITLES = [
    ['CAPTAIN', 'Captain', 'command', true], ['HEAD_COMMAND', 'Head of Command', 'command', true], ['COMMAND_OFFICER', 'Command Officer', 'command', false],
    ['DELTA_OSCAR', 'Delta Oscar (Duty Officer)', 'oscar', false], ['ALPHA_OSCAR', 'Alpha Oscar', 'oscar', false], ['ALPHA_OSCAR_LEAD', 'Team Lead - Alpha', 'oscar', true],
    ['TANGO_OSCAR', 'Tango Oscar', 'oscar', false], ['TANGO_OSCAR_LEAD', 'Team Lead - Tango', 'oscar', true], ['VICTOR_OSCAR', 'Victor Oscar', 'oscar', false], ['VICTOR_OSCAR_LEAD', 'Team Lead - Victor', 'oscar', true],
    ['NOVEMBER_DEN', 'November (Den)', 'oscar', false], ['NOVEMBER_DEN_LEAD', 'Team Lead - November (Den)', 'oscar', true], ['NOVEMBER_NEST', 'November (Nest)', 'oscar', false], ['NOVEMBER_NEST_LEAD', 'Team Lead - November (Nest)', 'oscar', true],
    ['SERIAL_OSCAR', 'Serial Oscar', 'oscar', false], ['COMPLIANCE_OSCAR', 'Compliance Oscar', 'oscar', false], ['WELFARE_OSCAR', 'Welfare Oscar', 'oscar', false], ['TRAINING_OSCAR', 'Training Oscar', 'oscar', false],
  ]
  T.official_titles = TITLES.map(([code, label, group, lead], i) => ({ id: uuid('title', i + 1), code, name: label, unit: group, is_fixed: false, is_team_lead: lead, max_positions: lead ? 1 : 20, description: `${label} on a programme`, created_at: at(-300 * DAY) }))
  const titleId = code => T.official_titles.find(row => row.code === code).id

  const cities = ['Lekki', 'Ikeja', 'Yaba', 'Surulere', 'Ajah', 'Gbagada']
  T.users = OFFICERS.map(([n, full_name, role, oscar, team, gender, , photo, seen], i) => ({
    id: u(n), email: `${full_name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.test`, full_name, role, oscar, team, gender,
    has_admin_access: n === 2 || n === 7, is_team_head: [8, 10, 5].includes(n), unit: oscar, phone: phone(100 + n), is_active: true, activation_status: 'active',
    is_directory_hidden: false, is_online: seen !== null, last_seen: at(seen === null ? -(60 + n * 37) : -seen), created_at: at(-(200 + n * 5) * DAY), updated_at: at(-n * HOUR),
    photo_url: photo ? publicImage('officer-photos', `officer-${n}.svg`) : null, avatar_url: null,
    // Officer 14 and 26 share today's date as their birthday.
    date_of_birth: [14, 26].includes(n) ? `199${n % 10}${lagosDay(0).slice(4)}` : `19${80 + (n % 18)}-${String((n % 12) + 1).padStart(2, '0')}-${String((n * 7) % 27 + 1).padStart(2, '0')}`,
    address: `${n} Example Close`, city: cities[i % cities.length], state: 'Lagos', local_government_area: 'Eti-Osa', nearest_bus_stop_landmark: 'Preview Roundabout',
    bio: 'Protocol officer who enjoys calm mornings and well-run arrivals.', job_title: ['Architect', 'Nurse', 'Software tester', 'Lecturer', 'Accountant'][i % 5],
    emergency_contact_name: 'A. Relative', emergency_contact_phone: phone(900 + n), location_sharing_enabled: false, notification_preferences: {},
    password_last_changed: at(-20 * DAY), password_last_notified: null, profile_completed_at: at(-90 * DAY), current_title_id: null, timezone: 'Africa/Lagos', created_by: null,
  }))
  for (const [n, full_name, oscar, team] of PENDING) T.users.push({
    id: u(n), email: `${full_name.toLowerCase().replace(/[^a-z]+/g, '.')}@example.test`, full_name, role: 'viewer', oscar, team, gender: 'female', has_admin_access: false, is_team_head: false,
    phone: phone(100 + n), is_active: false, activation_status: n === 43 ? 'declined' : 'pending', is_directory_hidden: false, is_online: false, last_seen: null, created_at: at(-n * 40), updated_at: at(-n * 40), photo_url: null, location_sharing_enabled: false,
  })
  T.signup_decisions = [{ id: uuid('decision', 1), user_id: u(43), decision: 'declined', reason: 'No unit head could confirm this applicant yet.', decided_by: u(8), decided_at: at(-2 * DAY) }]
  T.unit_memberships = OFFICERS.map(([n, , , , , , [slug, level]]) => ({ id: uuid('membership', n), unit_id: unit(slug), user_id: u(n), access_level: level, status: 'active', managed_by_legacy: true, assigned_by: u(1), joined_at: at(-180 * DAY), updated_at: at(-30 * DAY) }))
  for (const [n, , oscar] of PENDING) T.unit_memberships.push({ id: uuid('membership', n), unit_id: unit(oscar.includes('Den') ? 'november_den' : oscar.split(' ')[0].toLowerCase()), user_id: u(n), access_level: 'member', status: 'inactive', managed_by_legacy: true, joined_at: at(-1 * DAY), updated_at: at(-1 * DAY) })
  // The head of Welfare also helps in Training, so one officer has two units.
  T.unit_memberships.push({ id: uuid('membership', 60), unit_id: unit('training'), user_id: u(26), access_level: 'member', status: 'active', managed_by_legacy: false, assigned_by: u(28), joined_at: at(-60 * DAY), updated_at: at(-60 * DAY) })

  // ── Places ───────────────────────────────────────────────────────────────
  T.theatres = [
    ['Harbour Hall', '1 Lantern Wharf, Preview Island', 'Lagos', 4200, 'Auditorium', 'Two green rooms, ramp access, 400 kVA backup power', 6.4312, 3.4241],
    ['Rivergate Pavilion', '22 Rivergate Road', 'Lagos', 1800, 'Marquee', 'Covered drop-off, lounge, simultaneous interpretation booth', 6.4502, 3.4715],
    ['Dawnfield Centre', '8 Dawnfield Avenue', 'Abuja', 2600, 'Conference centre', 'Broadcast suite, 12 breakout rooms', 9.0579, 7.4951],
  ].map(([label, address, city, capacity, venue_type, facilities, latitude, longitude], i) => ({ id: uuid('theatre', i + 1), name: label, address, city, capacity, venue_type, facilities, latitude, longitude, contact: phone(300 + i), gate_instructions: 'Use Gate B; show the vehicle pass.', created_at: at(-200 * DAY), updated_at: at(-10 * DAY) }))
  const hall = T.theatres[0].id
  T.eagle_squares = [['Preview International Airport', 'PIA', 'Lagos', 6.5774, 3.3212], ['Lantern Domestic Terminal', 'LDT', 'Lagos', 6.5821, 3.3286], ['Dawnfield Airport', 'DFA', 'Abuja', 9.0068, 7.2632]]
    .map(([label, code, city, latitude, longitude], i) => ({ id: uuid('eagle', i + 1), name: label, code, city, country: 'Nigeria', latitude, longitude, contact: phone(320 + i), facilities: 'Protocol lounge, prayer room, covered pick-up bay', notes: 'Protocol desk is to the left of arrivals.', created_at: at(-200 * DAY), updated_at: at(-12 * DAY) }))

  const P = [1, 2, 3].map(n => uuid('program', n))
  T.programs = [
    { id: P[0], name: 'Harbour Light Summit', description: 'Two days of plenary sessions, a leaders’ luncheon and an evening of worship.', status: 'active', start_date: lagosDay(0), end_date: lagosDay(1), theatre_id: hall, budget: 18500000, hop_user_id: u(7), created_at: at(-45 * DAY) },
    { id: P[1], name: 'Rivergate Leaders’ Retreat', description: 'A smaller gathering for visiting leaders and their hosts.', status: 'planning', start_date: lagosDay(24), end_date: lagosDay(26), theatre_id: T.theatres[1].id, budget: 9200000, hop_user_id: null, created_at: at(-60 * DAY) },
    { id: P[2], name: 'Dawnfield Conference', description: 'The regional conference held at the Dawnfield Centre.', status: 'completed', start_date: lagosDay(-32), end_date: lagosDay(-30), theatre_id: T.theatres[2].id, budget: 14000000, hop_user_id: u(30), created_at: at(-120 * DAY) },
  ].map(row => ({ ...row, is_test: false, updated_at: at(-DAY) }))

  T.nests = [
    ['Marigold Suites', 'nest', '14 Marigold Crescent, Preview Island', P[0], 6.4355, 3.4390, 5], ['The Lantern House', 'nest', '3 Lantern Wharf', P[0], 6.4298, 3.4207, 4], ['Rivergate Lodge', 'nest', '20 Rivergate Road', P[1], 6.4522, 3.4702, 4],
    ['Harbour Den', 'den', 'Harbour Hall, East Wing', P[0], 6.4315, 3.4246, 5], ['Garden Den', 'den', 'Harbour Hall, Garden Level', P[0], 6.4309, 3.4238, 4],
  ].map(([label, type, address, program_id, latitude, longitude, rating], i) => ({ id: uuid('nest', i + 1), name: label, type, address, program_id, latitude, longitude, rating, city: 'Lagos', phone: phone(340 + i), email: `stay${i + 1}@example.test`, contact: 'Front desk', amenities: 'Wi-Fi, laundry, late checkout', facilities: 'Lift, generator, secure parking', check_in_time: '14:00', check_out_time: '12:00', room_assignments: [], created_at: at(-40 * DAY), updated_at: at(-DAY) }))
  T.nest_amenities = [['Wi-Fi', 1], ['Breakfast', 1], ['Laundry', 2]].map(([amenity, n], i) => ({ id: uuid('amenity', i + 1), amenity, nest_id: uuid('nest', n), created_at: at(-40 * DAY), updated_at: at(-40 * DAY) }))

  // ── Papas ────────────────────────────────────────────────────────────────
  const PAPAS = [
    [1, 'Bishop', 'Emeka Stonebridge', 'Presiding Bishop', 'Cedar Hill Assembly', 'Nigeria', 'Port Harcourt', P[0], 4, false, 'EX 214', 'Example Air'],
    [2, 'Rev. Dr.', 'Naledi Oakheart', 'Senior Pastor', 'Open Meadow Church', 'South Africa', 'Johannesburg', P[0], 3, false, 'PV 061', 'Preview Airways'],
    [3, 'Pastor', 'Mateo Ferrowyn', 'Lead Pastor', 'Casa do Porto Fellowship', 'Brazil', 'São Paulo', P[0], 5, false, 'PV 418', 'Preview Airways'],
    [4, 'Dr.', 'Ingrid Solvang-Adeyemi', 'Author and teacher', 'Northlight Institute', 'Norway', 'Oslo', P[0], 2, false, 'NL 702', 'Northlight Air'],
    [5, 'Apostle', 'Kwabena Larkfield', 'Founder', 'Riverstone Chapel', 'Ghana', 'Accra', P[0], 6, false, 'EX 330', 'Example Air'],
    [6, 'Minister', 'Temi Songbird', 'Worship leader', 'The Quiet Choir', 'Nigeria', 'Ibadan', P[0], 8, true, null, null],
    [7, 'Pastor (Mrs.)', 'Oluwaseyifunmi Brightwater-Okonkwo', 'Conference host', 'Harbour Light Network', 'Nigeria', 'Abuja', P[1], 3, false, 'EX 118', 'Example Air'],
    [8, 'Prof.', 'Hana Willowbrook', 'Visiting lecturer', 'Willow School of Leadership', 'Kenya', 'Nairobi', P[2], 2, false, 'PV 233', 'Preview Airways'],
  ]
  T.papas = PAPAS.map(([n, title, full_name, position, organization, country, city, program_id, crew, music, flight, airline], i) => {
    const active = program_id === P[0], shift = program_id === P[1] ? 23 : program_id === P[2] ? -33 : 0
    return {
      id: uuid('papa', n), title, full_name, position, organization, country, nationality: country, arrival_country: country, arrival_city: city, program_id,
      email: `papa${n}@example.test`, phone: phone(400 + n), short_bio: `${title} ${full_name} speaks on service, family and patient leadership.`,
      profile_photo_url: [3, 8].includes(n) ? null : publicImage('papa-photos', `papa-${n}.svg`), is_music_minister: music, is_first_time: [3, 4].includes(n), past_invites_count: [3, 4].includes(n) ? 0 : n % 4 + 1,
      vip_level: n % 2 ? 'gold' : 'standard', tags: ['speaker'], flight_number: flight, airline, flight_provider: airline,
      flight_arrival_time: flight ? (active ? at([-300, 95, -40, 340, 1600][i] ?? 60) : on(shift, '10:30')) : null,
      flight_departure_time: flight ? (active ? at([-360, -270, -560, -60, 1540][i] ?? 0) : on(shift, '06:30')) : null,
      arrival_date: lagosDay(shift), departure_date: lagosDay(shift + 2), entourage_count: crew, entourage_size: crew,
      personal_assistants: [{ name: 'Lola Everhart', role: 'Personal assistant', phone: phone(420 + n) }, { name: 'Jude Farrow', role: 'Media', phone: phone(440 + n) }].slice(0, n % 2 + 1),
      speaking_schedule: [{ day: lagosDay(shift), time: '10:00', topic: music ? 'Worship ministration' : 'The patient builder' }, { day: lagosDay(shift + 1), time: '18:30', topic: 'Light in the harbour' }].slice(0, n % 2 + 1),
      food_preferences: ['Jollof rice, grilled fish, no okra', 'Light continental breakfast, rooibos tea', 'Black coffee, fresh fruit', 'Vegetarian; enjoys pepper soup'][i % 4],
      dietary_restrictions: ['', 'No dairy', 'Peanut allergy', 'Vegetarian'][i % 4] || null, special_requirements: ['Wheelchair ramp at the side entrance', null, 'Interpreter for Portuguese', 'Quiet room before each session'][i % 4],
      accommodation_preferences: 'High floor, twin beds, blackout curtains', accommodations: n % 2 ? 'Marigold Suites, 501' : 'The Lantern House, 12', additional_notes: 'Prefers a short greeting line.', notes: null, needs: {},
      mic_preference: ['Lapel / Lavalier', 'Headset', 'Handheld'][i % 3], presentation_style: 'Pacing, uses the full stage', has_slides: !music && n % 2 === 0, needs_clicker: !music && n % 2 === 0, uses_stage_props: n === 4, stage_props_details: n === 4 ? 'A small ladder and a lantern' : null,
      needs_water_on_stage: true, water_temperature: 'Room temperature', needs_face_towels: n % 2 === 1, is_deleted: false, is_test: false, created_by: u(1), created_at: at(-(40 - n) * DAY), updated_at: at(-n * HOUR),
    }
  })
  const papa = n => uuid('papa', n)
  T.papa_private_details = T.papas.slice(0, 5).map((row, i) => ({ papa_id: row.id, passport_country: row.country, passport_number: `PREVIEW${1000 + i}`, passport_expiry: lagosDay(700 + i * 40), updated_at: at(-9 * DAY), updated_by: u(8) }))
  T.papa_entourage_members = [[1, 'Lola Everhart', 'personal_assistant'], [1, 'Jude Farrow', 'entourage'], [2, 'Thandi Oakheart', 'family'], [5, 'Kofi Larkfield', 'associate'], [6, 'Bayo Quaver', 'entourage']].map(([p, full_name, category], i) => ({ id: uuid('entourage', i + 1), papa_id: papa(p), full_name, category, title: null, phone: phone(460 + i), email: null, notes: null, created_by: u(10), created_at: at(-8 * DAY), updated_at: at(-8 * DAY) }))
  T.presentation_assets = [[2, 'The patient builder', 'patient-builder.pptx', 4_800_000, 2], [4, 'Lanterns and ladders', 'lanterns.pdf', 1_250_000, 1]].map(([p, title, original_name, file_size, version], i) => ({ id: uuid('asset', i + 1), papa_id: papa(p), program_id: P[0], title, original_name, file_size, version, storage_path: `presentations/${original_name}`, mime_type: 'application/pdf', uploaded_by: u(10), created_at: at(-(i + 1) * DAY) }))

  // ── Fleet ────────────────────────────────────────────────────────────────
  T.fleet_partners = [['Lantern Motors', 'external', 'Ola Tiller'], ['Internal fleet', 'internal', 'Tango desk']].map(([label, partner_type, contact_name], i) => ({ id: uuid('partner', i + 1), name: label, partner_type, contact_name, phone: phone(500 + i), email: `fleet${i + 1}@example.test`, is_active: true, notes: 'Vehicles ready two hours before each movement.', created_by: u(5), created_at: at(-90 * DAY), updated_at: at(-5 * DAY) }))
  T.tango_drivers = [['Bassey Kettleworth', 'partner', 'available'], ['Lawal Thornbury', 'internal', 'available'], ['Godwin Peppercorn', 'contract', 'available'], ['Uche Marlowe', 'internal', 'off_duty'], ['Sani Copperfield', 'partner', 'suspended'], ['Austin Wetherby', 'internal', 'available']]
    .map(([full_name, engagement_type, status], i) => ({ id: uuid('driver', i + 1), full_name, engagement_type, status, phone: phone(520 + i), alt_phone: i % 2 ? phone(540 + i) : null, partner_id: engagement_type === 'partner' ? uuid('partner', 1) : null, notes: i === 0 ? 'Knows the Lantern Wharf back road.' : null, photo_url: i < 3 ? publicImage('driver-photos', `driver-${i + 1}.svg`) : null, is_test: false, created_by: u(5), created_at: at(-80 * DAY), updated_at: at(-3 * DAY) }))
  T.tango_driver_licences = [420, 21, -6, 200, 90].map((days, i) => ({ id: uuid('licence', i + 1), driver_id: uuid('driver', i + 1), licence_number: `PRV-${7000 + i}`, licence_class: 'E', issued_on: lagosDay(-900), expires_on: lagosDay(days), verified_at: i % 2 ? null : at(-30 * DAY), verified_by: i % 2 ? null : u(5), created_at: at(-70 * DAY), updated_at: at(-30 * DAY), updated_by: u(5) }))
  T.cheetahs = [
    ['Cheetah 1', 'PRV-101-AA', 'Toyota', 'Land Cruiser', 'Black', 'SUV', 'in_use', 1], ['Cheetah 2', 'PRV-102-AB', 'Lexus', 'LX 570', 'White', 'SUV', 'in_use', 2], ['Cheetah 3', 'PRV-103-AC', 'Mercedes-Benz', 'V-Class', 'Silver', 'Van', 'available', 3],
    ['Cheetah 4', 'PRV-104-AD', 'Toyota', 'Hiace', 'White', 'Bus', 'available', 4], ['Cheetah 5', 'PRV-105-AE', 'Toyota', 'Camry', 'Grey', 'Sedan', 'maintenance', null], ['Cheetah 6', 'PRV-106-AF', 'Range Rover', 'Vogue', 'Black', 'SUV', 'in_use', 6],
  ].map(([call_sign, reg, make, model, color, vehicle_type, current_status, driver], i) => ({
    id: uuid('cheetah', i + 1), call_sign, name: call_sign, reg_no: reg, registration_number: reg, plate_number: reg, make, model, color, vehicle_type, year: 2019 + (i % 5), capacity: [7, 7, 8, 14, 5, 5][i], current_status, status: current_status,
    driver_name: driver ? T.tango_drivers[driver - 1].full_name : null, driver_phone: driver ? T.tango_drivers[driver - 1].phone : null, default_driver_id: driver ? uuid('driver', driver) : null, features: 'Tinted glass, chilled water, umbrella', fuel_status: ['Full', '3/4', '1/2'][i % 3], ownership_type: i % 3 ? 'internal' : 'partner', partner_id: i % 3 ? null : uuid('partner', 1),
    program_id: P[0], mileage: 41000 + i * 3700, last_service_mileage: 40000 + i * 3300, last_service_date: lagosDay(-40 - i), last_maintenance: lagosDay(-40 - i), next_maintenance: lagosDay(20 - i * 6), last_latitude: 6.45 + i / 200, last_longitude: 3.42 + i / 150, last_location_update: at(-i * 3), notes: i === 4 ? 'Front brake pads on order.' : null, is_test: false, created_at: at(-90 * DAY), updated_at: at(-i * HOUR),
  }))
  const cheetah = n => uuid('cheetah', n)
  T.vehicle_locations = T.cheetahs.slice(0, 3).map((row, i) => ({ id: uuid('vloc', i + 1), cheetah_id: row.id, latitude: row.last_latitude, longitude: row.last_longitude, heading: 90 * i, speed: 8 + i * 2, accuracy: 9, altitude: 12, timestamp: at(-i - 1), created_at: at(-i - 1), user_id: null }))
  T.tango_driver_assignments = [1, 2, 3, 6].map((d, i) => ({ id: uuid('dassign', i + 1), driver_id: uuid('driver', d), cheetah_id: cheetah(d), program_id: P[0], role: i === 3 ? 'backup' : 'primary', status: i === 2 ? 'assigned' : 'confirmed', starts_at: on(0, '06:00'), ends_at: on(1, '22:00'), notes: null, assigned_by: u(5), created_at: at(-3 * DAY), updated_at: at(-DAY) }))
  T.cheetah_flower_logs = [1, 2].map(n => ({ id: uuid('flower', n), cheetah_id: cheetah(n), checks: { F: true, L: true, O: true, W: n === 1, E: true, R: true }, all_passed: n === 1, performed_at: at(-n * 3 * HOUR), performed_by: u(17), performed_by_name: name(17) }))

  // ── Journeys: every state the boards can show ────────────────────────────
  const EAGLE = 'Eagle Square (Preview International Airport)', NEST = 'Marigold Suites (Nest)', NEST2 = 'The Lantern House (Nest)', THEATRE = 'Harbour Hall (Theatre)'
  // n, papa, from, to, status, call sign, etd, eta, lead DO, cheetah, reported minutes ago, programme
  const JOURNEYS = [
    [1, 1, NEST, THEATRE, 'cocktail', 'Cocktail', -22, 14, 3, 1, 6, P[0]],
    [2, 2, NEST2, THEATRE, 'first_course', 'First Course', -5, 30, 19, 2, 5, P[0]],
    [3, 4, NEST, THEATRE, 'chapman', 'Chapman', -70, -18, 20, 3, 18, P[0]],
    [4, 6, THEATRE, NEST2, 'dessert', 'Dessert', -12, 25, 21, 4, 11, P[0]],
    [5, 3, EAGLE, NEST, 'broken_arrow', 'Broken Arrow', -48, 5, 19, 6, 8, P[0]],
    [6, 5, EAGLE, NEST2, 'planned', null, 340, 400, 3, 1, null, P[0]],
    [7, 1, THEATRE, NEST, 'planned', null, 210, 245, 3, 1, null, P[0]],
    [8, 2, THEATRE, EAGLE, 'planned', null, 2 * DAY, 2 * DAY + 60, 20, 2, null, P[0]],
    [9, 1, EAGLE, NEST, 'completed', 'Cocktail', -330, -270, 3, 1, 265, P[0]],
    [10, 8, NEST, 'Dawnfield Airport (Eagle Square)', 'completed', 'Dessert', -30 * DAY, -30 * DAY + 50, 3, 3, 30 * DAY - 50, P[2]],
    [11, 4, NEST2, 'City tour', 'cancelled', null, -DAY, -DAY + 90, 20, 5, DAY, P[0]],
    [12, 7, EAGLE, 'Rivergate Lodge (Nest)', 'planned', null, 23 * DAY, 23 * DAY + 70, 21, 2, null, P[1]],
  ]
  T.journeys = JOURNEYS.map(([n, p, origin, destination, status, sign, etd, eta, lead, car, reported, program_id]) => {
    const done = status === 'completed'
    return {
      id: uuid('journey', n), name: `Movement ${n}`, description: null, papa_id: papa(p), program_id, origin, destination, status, current_status: status, current_call_sign: sign,
      etd: at(etd), eta: at(eta), scheduled_departure: at(etd), scheduled_arrival: at(eta), start_date: at(etd).slice(0, 10), end_date: null, status_updated_at: reported == null ? null : at(-reported),
      assigned_cheetah_id: cheetah(car), assigned_do_id: u(lead), assigned_duty_officer_id: u(lead), assigned_nest_id: /Nest/.test(origin + destination) ? uuid('nest', /Lantern/.test(origin + destination) ? 2 : 1) : null,
      assigned_eagle_square_id: /Eagle/.test(origin + destination) ? uuid('eagle', n === 10 ? 3 : 1) : null, assigned_theatre_id: /Theatre/.test(origin + destination) ? hall : null,
      journey_type: /Eagle/.test(origin) ? 'airport_to_nest' : /Theatre/.test(destination) ? 'nest_to_theatre' : 'theatre_to_nest', notes: n % 3 === 0 ? 'Use the wharf road; the bridge is busy after 16:00.' : null, telemetry_enabled: true, route_geojson: null,
      last_latitude: 6.45 + n / 300, last_longitude: 3.40 + n / 250, last_location_update: at(-2), completed_at: done ? at(eta) : null, completed_by: done ? u(lead) : null, do_completion_reason: done ? (n === 10 ? 'flight_departed' : 'nest_settled') : null, do_return_destination: n === 10 ? 'eagle_square' : null,
      do_travel_city: null, do_travel_started_at: null, do_travel_arrived_at: null, archived_at: null, archived_by: null, is_deleted: false, deleted_at: null, deleted_by: null, is_test: false, created_by: u(2), created_at: at(Math.min(etd, 0) - 3 * DAY - n * 11), updated_at: at(-(reported ?? 60)),
    }
  })
  const journey = n => uuid('journey', n)
  T.journey_papas = T.journeys.map(row => ({ journey_id: row.id, papa_id: row.papa_id, is_primary: true, created_at: row.created_at }))
  T.journey_papas.push({ journey_id: journey(4), papa_id: papa(2), is_primary: false, created_at: at(-DAY) })
  let doRow = 0
  T.journey_duty_officers = JOURNEYS.flatMap(([n, , , , status, , , , lead]) => [
    { id: uuid('jdo', ++doRow), journey_id: journey(n), user_id: u(lead), is_lead: true, status: 'acknowledged', acknowledged_at: at(-2 * DAY), created_at: at(-3 * DAY) },
    ...(n % 2 === 1 ? [{ id: uuid('jdo', ++doRow), journey_id: journey(n), user_id: u(lead === 21 ? 20 : 21), is_lead: false, status: n === 7 ? 'pending' : 'acknowledged', acknowledged_at: status === 'planned' ? null : at(-2 * DAY), created_at: at(-3 * DAY) }] : []),
  ])
  T.journey_cheetahs = JOURNEYS.map(([n, , , , status, , , , , car]) => ({ id: uuid('jcar', n), journey_id: journey(n), cheetah_id: cheetah(car), assignment_role: 'primary', driver_id: uuid('driver', car), driver_name: T.tango_drivers[car - 1].full_name, driver_phone: T.tango_drivers[car - 1].phone, status: status === 'completed' ? 'completed' : status === 'cancelled' ? 'cancelled' : status === 'planned' ? 'assigned' : 'en_route', assigned_by: u(5), created_at: at(-3 * DAY), updated_at: at(-DAY) }))
  T.journey_cheetahs.push({ ...T.journey_cheetahs[0], id: uuid('jcar', 40), cheetah_id: cheetah(4), driver_id: uuid('driver', 4), driver_name: T.tango_drivers[3].full_name, driver_phone: T.tango_drivers[3].phone, assignment_role: 'luggage' })
  let eventRow = 0
  const event = (n, event_type, minutes, by, description = null) => ({ id: uuid('event', ++eventRow), journey_id: journey(n), event_type, description, notes: null, metadata: {}, latitude: null, longitude: null, triggered_at: at(-minutes), created_at: at(-minutes), triggered_by: u(by) })
  T.journey_events = [
    event(1, 'First Course', 22, 3), event(1, 'Cocktail', 14, 3), event(1, 'Blue Cocktail', 6, 3, 'Slow at the wharf junction'), event(2, 'First Course', 5, 19), event(3, 'First Course', 70, 20), event(3, 'Cocktail', 58, 20), event(3, 'Chapman', 18, 20, 'Received at Gate B'),
    event(4, 'Dessert', 11, 21), event(5, 'Cocktail', 44, 19), event(5, 'Red Cocktail', 26, 19, 'Long queue at the toll'), event(5, 'Broken Arrow', 8, 19, 'Flat tyre on the flyover, Papa is safe'), event(9, 'Vanguard', 345, 3), event(9, 'Cocktail', 320, 3), event(9, 'Arrived', 270, 3), event(10, 'Dessert', 30 * DAY, 3),
  ]
  T.do_feedback_forms = [
    { id: uuid('feedback', 1), journey_id: journey(3), submitted_by: u(20), submitted_by_name: name(20), overall_rating: 5, principal_wellbeing: 'Rested, cheerful and on time', what_went_well: 'The Nest had breakfast ready early and the convoy left on time.', what_didnt_go_as_plan: 'One radio had a flat battery.', improvements: 'Charge spare radios overnight.', logistics_notes: 'Two bags sent ahead.', accommodation_notes: 'Room was quiet.', team_feedback: 'Great teamwork at the gate.', incidents: null, finance_expenses: '₦12,500 for water and snacks', monetary_gifts: null, submitted_at: at(-DAY) },
    { id: uuid('feedback', 2), journey_id: journey(11), submitted_by: u(21), submitted_by_name: name(21), overall_rating: 4, principal_wellbeing: 'A little tired after the flight', what_went_well: 'Quick clearance at arrivals.', what_didnt_go_as_plan: 'Tour moved because of rain.', improvements: 'Have an indoor option.', logistics_notes: null, accommodation_notes: null, team_feedback: null, incidents: 'None', finance_expenses: null, monetary_gifts: null, submitted_at: at(-2 * DAY) },
  ]
  T.driver_feedback = [[9, 1, 3, 5], [10, 3, 3, 4], [3, 3, 20, 5], [11, 5, 20, 3]].map(([j, car, by, rating], i) => ({ id: uuid('dfeedback', i + 1), journey_id: journey(j), cheetah_id: cheetah(car), driver_id: uuid('driver', car), papa_id: T.journeys[j - 1].papa_id, reviewer_id: u(by), rating, safety_rating: rating, punctuality_rating: Math.min(5, rating + 1), cleanliness_rating: rating, notes: i ? 'Smooth and courteous.' : 'Calm in traffic, knew a better route.', status: 'submitted', created_at: at(-(i + 1) * 5 * HOUR), updated_at: at(-(i + 1) * 5 * HOUR) }))
  T.incidents = [
    { type: 'BROKEN ARROW', severity: 'critical', status: 'open', description: 'Flat tyre on the flyover. Papa is safe in the support vehicle.', journey_id: journey(5), created_at: at(-8), reported_by: u(19) },
    { type: 'Medical', severity: 'medium', status: 'open', description: 'A guest felt faint near the east entrance; first aid attending.', journey_id: null, created_at: at(-95), reported_by: u(11) },
    { type: 'Security', severity: 'high', status: 'investigating', description: 'Unaccredited photographer turned away at Gate B.', journey_id: journey(3), created_at: at(-7 * HOUR), reported_by: u(20) },
    { type: 'Vehicle', severity: 'low', status: 'resolved', description: 'Cheetah 5 returned to the bay with worn brake pads.', journey_id: null, created_at: at(-DAY), reported_by: u(17), resolved_at: at(-20 * HOUR), resolved_by: u(5) },
  ].map((row, i) => ({ id: uuid('incident', i + 1), program_id: P[0], latitude: 6.45, longitude: 3.41, reported_at: row.created_at, created_by: row.reported_by, updated_at: row.created_at, resolved_at: null, resolved_by: null, acknowledged_at: null, acknowledged_by: null, ...row }))
  T.user_locations = [[3, 6.4461, 3.4302, 10.6], [19, 6.4630, 3.4025, 0], [20, 6.4314, 3.4243, 0], [21, 6.4341, 3.4318, 6.7], [9, 6.5776, 3.3215, 0]].map(([n, latitude, longitude, speed], i) => ({ id: uuid('uloc', i + 1), user_id: u(n), latitude, longitude, speed, accuracy: 12, altitude: 8, heading: 45 * i, battery_level: 88 - i * 15, device_id: null, is_active: true, created_at: at(-i * 0.4), updated_at: at(-i * 0.4) }))

  // ── Titles on programmes ─────────────────────────────────────────────────
  const ROSTER = [[1, 'COMMAND_OFFICER'], [2, 'CAPTAIN'], [7, 'HEAD_COMMAND'], [30, 'COMMAND_OFFICER'], [3, 'DELTA_OSCAR'], [19, 'DELTA_OSCAR'], [20, 'DELTA_OSCAR'], [21, 'DELTA_OSCAR'], [8, 'ALPHA_OSCAR_LEAD'], [9, 'ALPHA_OSCAR'], [5, 'TANGO_OSCAR_LEAD'], [17, 'TANGO_OSCAR'], [18, 'TANGO_OSCAR'], [10, 'VICTOR_OSCAR_LEAD'], [11, 'VICTOR_OSCAR'], [12, 'NOVEMBER_NEST_LEAD'], [13, 'NOVEMBER_NEST'], [4, 'NOVEMBER_DEN_LEAD'], [14, 'NOVEMBER_DEN'], [15, 'NOVEMBER_DEN'], [22, 'SERIAL_OSCAR'], [24, 'COMPLIANCE_OSCAR'], [26, 'WELFARE_OSCAR']]
  T.title_assignments = ROSTER.map(([n, code], i) => ({ id: uuid('tassign', i + 1), user_id: u(n), title_id: titleId(code), program_id: P[0], is_active: true, assigned_at: at(-14 * DAY), assigned_by: u(1), created_at: at(-14 * DAY), notes: null }))
  for (const [n, code] of ROSTER) T.users.find(row => row.id === u(n)).current_title_id = titleId(code)
  T.title_assignments.push(...[[3, 'DELTA_OSCAR'], [4, 'NOVEMBER_DEN_LEAD'], [5, 'TANGO_OSCAR_LEAD'], [20, 'DELTA_OSCAR']].map(([n, code], i) => ({ id: uuid('tassign', 60 + i), user_id: u(n), title_id: titleId(code), program_id: P[2], is_active: false, assigned_at: at(-60 * DAY), assigned_by: u(1), created_at: at(-60 * DAY), notes: null })))
  T.program_addition_requests = [{ id: uuid('addition', 1), program_id: P[0], user_id: u(16), requested_by: u(4), unit_slug: 'november_den', title_code: 'NOVEMBER_DEN', status: 'pending', reason: 'We are one short for tomorrow evening.', had_availability: true, created_at: at(-3 * HOUR), decided_at: null, decided_by: null, decision_note: null }]
  T.unit_programme_grants = [[17, 'tango'], [11, 'victor'], [9, 'alpha']].map(([n, slug], i) => ({ id: uuid('grant', i + 1), unit_id: unit(slug), user_id: u(n), program_id: P[0], granted_by: u(1), created_at: at(-7 * DAY), revoked_at: null, revoked_by: null }))

  // ── Programme schedule, venues and flights ───────────────────────────────
  T.program_days = [0, 1].map(n => ({ id: uuid('day', n + 1), program_id: P[0], date: lagosDay(n), title: n ? 'Day two: Send' : 'Day one: Gather', created_at: at(-20 * DAY) }))
  T.program_sessions = [[1, 'Morning plenary', '10:00', '12:30', 'morning'], [1, 'Leaders’ luncheon', '13:00', '14:30', 'afternoon'], [1, 'Evening of worship', '18:00', '21:00', 'evening'], [2, 'Morning plenary', '10:00', '12:30', 'morning'], [2, 'Commissioning service', '17:00', '20:00', 'evening']]
    .map(([d, title, start_time, end_time, session_type], i) => ({ id: uuid('session', i + 1), day_id: uuid('day', d), title, start_time, end_time, session_type, venue: 'Harbour Hall', description: 'Doors open 45 minutes before.', created_at: at(-20 * DAY) }))
  T.session_speakers = [[1, 1, 'The patient builder', true], [1, 2, 'Roots before branches', false], [2, 4, 'Lanterns and ladders', false], [3, 6, 'Worship ministration', false], [4, 5, 'Open doors', true]].map(([s, p, topic, is_keynote], i) => ({ id: uuid('speaker', i + 1), session_id: uuid('session', s), papa_id: papa(p), topic, is_keynote, time_slot: ['10:15', '11:15', '13:20', '18:30', '10:15'][i], duration_minutes: 40, created_at: at(-20 * DAY) }))
  T.program_venues = [[1, P[0], hall, 'Main auditorium', true, 'active'], [2, P[0], T.theatres[1].id, 'Overflow and luncheon', false, 'planned'], [3, P[1], T.theatres[1].id, 'Retreat marquee', true, 'planned']].map(([n, program_id, theatre_id, label, is_primary, status]) => ({ id: uuid('venue', n), program_id, theatre_id, label, is_primary, status, starts_at: program_id === P[0] ? on(0, '07:00') : on(24, '08:00'), ends_at: program_id === P[0] ? on(1, '22:00') : on(26, '18:00'), timezone: 'Africa/Lagos', created_by: u(10), created_at: at(-18 * DAY), updated_at: at(-DAY) }))
  T.unit_deployments = [{ id: uuid('deploy', 1), program_venue_id: uuid('venue', 1), unit_id: unit('victor'), lead_user_id: u(10), readiness: 80, status: 'live', notes: 'Gate B and the side aisle are covered.', created_by: u(10), created_at: at(-5 * DAY), updated_at: at(-HOUR) }]
  T.unit_deployment_members = [10, 11, 6].map((n, i) => ({ id: uuid('dmember', i + 1), deployment_id: uuid('deploy', 1), user_id: u(n), role: i ? 'member' : 'lead', shift_start: on(0, '08:00'), shift_end: on(0, '21:00'), assigned_by: u(10), created_at: at(-5 * DAY) }))
  T.operational_posts = [['Gate B', 'GB', 2, 'staffed'], ['Papa entrance', 'PE', 2, 'active'], ['Green room door', 'GR', 1, 'open'], ['Protocol lounge', 'PL', 3, 'staffed']].map(([label, code, capacity, status], i) => ({ id: uuid('post', i + 1), program_venue_id: uuid('venue', 1), unit_id: unit('victor'), label, code, capacity, status, starts_at: on(0, '08:00'), ends_at: on(0, '21:00'), notes: i === 0 ? 'Radio channel 4.' : null, created_by: u(10), created_at: at(-5 * DAY), updated_at: at(-HOUR) }))
  T.operational_post_assignments = [[1, 11], [1, 20], [2, 10], [4, 6]].map(([p, n], i) => ({ id: uuid('passign', i + 1), post_id: uuid('post', p), user_id: u(n), assignment_role: 'primary', assigned_by: u(10), assigned_at: at(-4 * DAY) }))
  T.welcome_parties = [{ id: uuid('party', 1), program_venue_id: uuid('venue', 1), papa_id: papa(1), label: 'Bishop Stonebridge arrival', status: 'ready', scheduled_start: at(10), scheduled_end: at(40), notes: 'Flowers at the kerb.', created_by: u(10), created_at: at(-2 * DAY), updated_at: at(-HOUR) }]
  T.welcome_party_members = [10, 11].map((n, i) => ({ id: uuid('pmember', i + 1), party_id: uuid('party', 1), user_id: u(n), role: i ? 'member' : 'lead', assigned_by: u(10), created_at: at(-2 * DAY) }))
  T.senior_ministers = [['Pastor', 'Olamide Fairweather', 'Harbour Light Network'], ['Rev.', 'Chinwe Ashdown', 'Cedar Hill Assembly'], ['Elder', 'Dapo Lindqvist', 'Harbour Light Network'], ['Pastor', 'Mercy Hazelwood', 'Riverstone Chapel']].map(([title, full_name, organization], i) => ({ id: uuid('minister', i + 1), title, full_name, organization, phone: phone(600 + i), email: `minister${i + 1}@example.test`, notes: null, created_by: u(10), created_at: at(-30 * DAY), updated_at: at(-3 * DAY) }))
  T.program_senior_ministers = T.senior_ministers.map((row, i) => ({ id: uuid('pminister', i + 1), program_id: P[0], senior_minister_id: row.id, papa_id: null, theatre_id: hall, seat_label: `A${i + 1}`, badge_number: `HL-${100 + i}`, accreditation_status: ['issued', 'printed', 'approved', 'pending'][i], arrival_status: ['seated', 'arrived', 'expected', 'expected'][i], notes: null, added_by: u(10), created_at: at(-9 * DAY), updated_at: at(-HOUR) }))
  T.seat_arrangements = [{ id: uuid('seat', 1), program_id: P[0], theatre_id: hall, arrangement_date: lagosDay(0), session_name: 'Morning plenary', session_order: 1, layout: { rows: [{ label: 'Row A', seats: ['Pastor O. Fairweather', 'Rev. C. Ashdown', '', 'Elder D. Lindqvist', '', ''] }, { label: 'Row B', seats: ['', 'Pastor M. Hazelwood', '', '', '', ''] }, { label: 'Row C', seats: ['', '', '', '', '', ''] }] }, notes: 'Keep A3 free for the host.', publication_status: 'published', published_at: at(-DAY), published_by: u(10), version: 2, created_by: u(10), created_at: at(-4 * DAY), updated_at: at(-DAY) }]
  T.seat_assignments = [['Row A', '1', uuid('minister', 1), null], ['Row A', '2', uuid('minister', 2), null], ['Row A', '5', null, papa(1)], ['Row B', '1', null, papa(2)]].map(([row_label, seat_label, senior_minister_id, papa_id], i) => ({ id: uuid('sassign', i + 1), arrangement_id: uuid('seat', 1), row_label, seat_label, senior_minister_id, papa_id, occupant_name: null, notes: null, created_by: u(10), created_at: at(-3 * DAY), updated_at: at(-3 * DAY) }))
  T.theatre_vips = [['Chief (Mrs.)', 'Adunni Larkhaven', 'Host committee'], ['Mr.', 'Peter Vantongeren', 'Partner organisation']].map(([title, full_name, organization], i) => ({ id: uuid('vip', i + 1), title, full_name, organization, access_level: i ? 'standard' : 'vip', contact_info: phone(620 + i), photo_url: null, notes: 'Front row, stage left.', program_id: P[0], theatre_id: hall, face_descriptor: null, created_by: u(10), created_at: at(-6 * DAY), updated_at: at(-6 * DAY) }))
  T.papa_book_batches = [{ id: uuid('book', 1), papa_id: papa(4), program_id: P[0], title: 'Lanterns and Ladders', isbn: '000-0-00-000000-0', unit_price: 6500, currency: 'NGN', quantity_received: 120, notes: null, created_by: u(10), created_at: at(-2 * DAY), updated_at: at(-DAY) }]
  T.papa_book_movements = [['sale', 34], ['return', 2]].map(([movement_type, quantity], i) => ({ id: uuid('bookmove', i + 1), batch_id: uuid('book', 1), movement_type, quantity, amount: quantity * 6500, notes: null, created_by: u(10), created_at: at(-(i + 1) * 4 * HOUR) }))

  T.flight_itineraries = [1, 2, 3, 4, 5].map(n => ({ id: uuid('itin', n), papa_id: papa(n), program_id: P[0], status: n === 1 ? 'completed' : 'active', notes: null, created_by: u(8), created_at: at(-10 * DAY - n), updated_at: at(-n * 30) }))
  const LEGS = [['EX 214', 'Example Air', 'PHC', 'landed', -360, -300], ['PV 061', 'Preview Airways', 'JNB', 'in_air', -270, 95], ['PV 418', 'Preview Airways', 'GRU', 'landed', -560, -40], ['NL 702', 'Northlight Air', 'OSL', 'delayed', -60, 340], ['EX 330', 'Example Air', 'ACC', 'scheduled', 1540, 1600]]
  T.flight_legs = LEGS.map(([flight_number, airline, departure_airport, status, dep, arr], i) => ({ id: uuid('leg', i + 1), itinerary_id: uuid('itin', i + 1), leg_order: 1, flight_number, airline, adsb_callsign: null, icao24: null, departure_airport, arrival_airport: 'PIA', status, scheduled_departure: at(dep), scheduled_arrival: at(arr), actual_departure: status === 'scheduled' ? null : at(dep + 6), actual_arrival: status === 'landed' ? at(arr + 4) : null, current_latitude: status === 'in_air' ? 1.9 : null, current_longitude: status === 'in_air' ? 8.6 : null, altitude: status === 'in_air' ? 11200 : null, velocity: status === 'in_air' ? 236 : null, heading: 320, last_seen_at: status === 'in_air' ? at(-2) : null, source: 'manual', telemetry_confidence: status === 'in_air' ? 'matched' : 'scheduled', telemetry_source: null, created_at: at(-10 * DAY), updated_at: at(-4) }))
  const MILESTONES = [['t_minus_2w', -20160, 'Confirm visa status (international guest)', 'HOD / AO'], ['t_minus_1w', -10080, 'Get the flight information (airline, flight number, ETA)', 'HOD / AO'], ['t_minus_24h', -1440, 'Finalise all arrival arrangements at the Eagle Square', 'HOD / AO'], ['t_minus_24h', -1440, 'Confirm the required Cheetah(s) are available with the TO', 'TO with HOD / AO'], ['t_minus_12h', -720, 'Confirm immigration formalities', 'AO / HOD'], ['t_minus_6h', -360, 'Check and approve the Cheetah parking and pick-up points', 'AO'], ['t_minus_2h', -120, 'At least two AOs at the Eagle Square', 'AO'], ['t_minus_2h', -120, 'Confirm the actual ETA with the airline', 'AO'], ['t_minus_1h', -60, 'Drivers and escorts oriented and the route arranged', 'TO'], ['on_landing', 0, 'Coordinate bag and baggage tagging at the arrival lounge', 'AO'], ['on_landing', 0, 'Call for transport and confirm the landing to the Nest Officer', 'AO']]
  T.alpha_arrival_timelines = [2, 4].map(n => ({ id: uuid('timeline', n), program_id: P[0], papa_id: papa(n), eagle_square_id: uuid('eagle', 1), eta_override: null, notes: n === 2 ? 'Two trolleys needed.' : null, created_by: u(8), created_at: at(-15 * DAY), updated_at: at(-HOUR) }))
  T.alpha_arrival_timeline_items = [2, 4].flatMap(n => MILESTONES.map(([milestone_key, offset_minutes, label, owner], i) => ({ id: uuid('titem', n * 100 + i), timeline_id: uuid('timeline', n), milestone_key, offset_minutes, label, owner, sop_ref: 'TCNP.01.04', position: i + 1, done_at: i < (n === 2 ? 6 : 3) ? at(-(20 - i) * HOUR) : null, done_by: i < (n === 2 ? 6 : 3) ? u(9) : null, note: n === 2 && i === 4 ? 'Desk officer has the list.' : null, note_by: n === 2 && i === 4 ? u(9) : null, note_at: n === 2 && i === 4 ? at(-9 * HOUR) : null })))

  // ── Nest rooms ───────────────────────────────────────────────────────────
  T.nest_rooms = [[1, '501', 'Suite', 'occupied'], [1, '502', 'Double', 'ready'], [1, '503', 'Double', 'inspection_due'], [2, '12', 'Suite', 'occupied'], [2, '14', 'Twin', 'preparing'], [2, '15', 'Twin', 'out_of_service'], [3, 'R1', 'Cottage', 'available']].map(([nest, room_number, room_type, status], i) => ({ id: uuid('room', i + 1), nest_id: uuid('nest', nest), room_number, room_type, status, name: `Room ${room_number}`, floor: room_number[0], notes: status === 'out_of_service' ? 'Shower leaking' : null, created_by: u(12), created_at: at(-30 * DAY), updated_at: at(-HOUR) }))
  T.nest_room_stays = [[1, 1, 'checked_in'], [4, 2, 'checked_in'], [3, 3, 'preparing'], [5, 5, 'reserved']].map(([room, p, status], i) => ({ id: uuid('stay', i + 1), room_id: uuid('room', room), papa_id: papa(p), program_id: P[0], status, planned_check_in: at(i < 2 ? -260 : 60 + i * 200), planned_check_out: on(2, '11:00'), actual_check_in: i < 2 ? at(-255) : null, actual_check_out: null, special_requests: i === 2 ? 'Peanut-free welcome tray' : null, assigned_by: u(12), created_at: at(-4 * DAY), updated_at: at(-HOUR) }))
  T.nest_room_guests = [[1, 'Emeka Stonebridge', true, 'Papa'], [1, 'Lola Everhart', false, 'PA'], [2, 'Naledi Oakheart', true, 'Papa'], [3, 'Mateo Ferrowyn', true, 'Papa']].map(([stay, full_name, is_primary, relationship], i) => ({ id: uuid('guest', i + 1), stay_id: uuid('stay', stay), full_name, is_primary, relationship, created_at: at(-4 * DAY) }))
  T.nest_room_inspections = [[3, 'assigned', 45], [1, 'passed', -300], [5, 'attention', -30]].map(([room, status, due], i) => ({ id: uuid('inspect', i + 1), room_id: uuid('room', room), stay_id: null, status, checklist: { linen: status === 'passed', bathroom: status === 'passed', climate: true, refreshments: false, gifts: false, security: true }, due_at: at(due), inspected_at: status === 'assigned' ? null : at(-310), inspected_by: status === 'assigned' ? null : u(12), assigned_to: u(13), notes: null, created_at: at(-DAY), updated_at: at(-HOUR) }))
  T.nest_room_items = [[1, 'Welcome hamper', 'gift', 'delivered'], [1, 'Handwritten note', 'welcome_note', 'placed'], [3, 'Fruit tray (no peanuts)', 'food', 'planned'], [4, 'Humidifier', 'equipment', 'placed']].map(([room, item_name, category, status], i) => ({ id: uuid('ritem', i + 1), room_id: uuid('room', room), stay_id: null, item_name, category, status, quantity: 1, notes: null, photo_path: null, created_by: u(12), created_at: at(-DAY), updated_at: at(-HOUR) }))
  T.nest_room_issues = [[6, 'Shower leaking onto the corridor carpet', 'high', 'in_progress', true], [2, 'Bedside lamp flickers', 'low', 'open', false]].map(([room, title, severity, status, next_use_blocked], i) => ({ id: uuid('issue', i + 1), room_id: uuid('room', room), stay_id: null, title, severity, status, next_use_blocked, description: 'Front desk informed.', assigned_to: u(13), reported_by: u(12), resolution_notes: null, resolved_at: null, created_at: at(-(i + 2) * HOUR), updated_at: at(-HOUR) }))
  T.nest_comfort_logs = [{ id: uuid('comfort', 1), nest_id: uuid('nest', 1), checks: Array.from({ length: 17 }, (_, i) => i < 15), all_passed: false, performed_at: at(-3 * HOUR), performed_by: u(12), performed_by_name: name(12) }]
  T.noscar_assignments = [[13, 1, 'nest', P[0]], [21, 2, 'nest', P[0]], [14, 4, 'theatre', P[0]], [15, 5, 'theatre', P[0]]].map(([n, nest, assignment_type, program_id], i) => ({ id: uuid('nassign', i + 1), user_id: u(n), nest_id: uuid('nest', nest), assignment_type, program_id, is_active: true, assigned_date: at(-3 * DAY), notes: null, created_by: u(12), created_at: at(-3 * DAY), updated_at: at(-3 * DAY) }))
  T.papa_accommodations = [[1, 1, 'Suite 501'], [2, 2, 'Room 12'], [4, 1, 'Room 502']].map(([p, nest, room_info], i) => ({ id: uuid('accom', i + 1), papa_id: papa(p), nest_id: uuid('nest', nest), program_id: P[0], hotel_name: T.nests[nest - 1].name, location: T.nests[nest - 1].address, room_info, distance_km: 3.2 + i, travel_duration_mins: 15 + i * 5, check_in: lagosDay(0), check_out: lagosDay(2), notes: null, created_by: u(12), created_at: at(-5 * DAY), updated_at: at(-DAY) }))
  T.hospitality_places = [['The Copper Ladle', 'restaurant', 'Slow-cooked local dishes with a harbour view.'], ['Mangrove Boardwalk', 'nature', 'A shaded one-kilometre walk, best before ten.'], ['Loom & Lantern', 'shopping', 'Handwoven cloth and small gifts.'], ['Old Customs House', 'culture', 'Guided tours on the hour.']].map(([label, category, description], i) => ({ id: uuid('place', i + 1), name: label, category, description, address: `${i + 4} Lantern Wharf`, city: 'Lagos', tips: 'Call ahead for parties above six.', image_paths: [], latitude: 6.43 + i / 100, longitude: 3.42, created_by: u(12), created_at: at(-(i + 1) * DAY), updated_at: at(-(i + 1) * DAY) }))

  // ── The Den ──────────────────────────────────────────────────────────────
  T.vendors = [['Copper Ladle Kitchens', 'Nigerian and continental', ['catering', 'small chops']], ['Marble & Mint', 'Desserts and mocktails', ['drinks', 'dessert']], ['Petal Post', null, ['flowers', 'decor']]].map(([label, cuisine_note, service_categories], i) => ({ id: uuid('vendor', i + 1), name: label, cuisine_note, service_categories, contact_name: ['Ada Ladle', 'Remi Mint', 'Joy Petal'][i], phone: phone(700 + i), email: `vendor${i + 1}@example.test`, is_active: true, sla_notes: 'Setup complete one hour before service.', created_by: u(4), created_at: at(-60 * DAY), updated_at: at(-4 * DAY) }))
  T.vendor_price_items = [['Lunch buffet', 'per guest', 9500], ['Small chops tray', 'tray', 18000]].map(([item, per, price], i) => ({ id: uuid('price', i + 1), vendor_id: uuid('vendor', 1), item, unit: per, price, currency: 'NGN', note: null, created_at: at(-30 * DAY), updated_at: at(-30 * DAY), updated_by: u(4) }))
  T.vendor_engagements = [[1, 'Lunch and dinner', 2_400_000, 'confirmed'], [2, 'Dessert bar', 380_000, 'planned'], [3, 'Den flowers', 210_000, 'delivered']].map(([v, service, amount, status], i) => ({ id: uuid('engage', i + 1), vendor_id: uuid('vendor', v), program_id: P[0], service, amount, currency: 'NGN', status, notes: null, created_by: u(4), created_at: at(-9 * DAY), updated_at: at(-DAY) }))
  T.vendor_ratings = [[1, 5, 'Hot food, on time, tidy team.', 4], [1, 4, 'Good; more vegetarian choices next time.', 14], [2, 4, 'Lovely presentation.', 4]].map(([v, rating, comment, by], i) => ({ id: uuid('vrating', i + 1), vendor_id: uuid('vendor', v), program_id: P[2], rating, comment, created_by: u(by), created_at: at(-28 * DAY + i) }))
  T.vendor_feedback = [[1, 5, 6], [1, 4, 20], [2, 4, 23], [3, 5, 6]].map(([v, rating, by], i) => ({ id: uuid('vfeedback', i + 1), vendor_id: uuid('vendor', v), program_id: P[2], reviewer_id: u(by), rating, food_quality: rating, timeliness: 4, comment: ['Best jollof of the season.', 'Served quickly.', 'The mint cooler was a hit.', 'Fresh flowers both days.'][i], created_at: at(-(20 + i) * DAY), updated_at: at(-(20 + i) * DAY) }))
  T.program_menus = [['breakfast', 'Harbour breakfast', ['Akara and pap', 'Fruit salad', 'Omelette station'], 0], ['lunch', 'Leaders’ luncheon', ['Jollof rice', 'Grilled croaker', 'Garden egg stew', 'Mint cooler'], 0], ['dinner', 'Evening supper', ['Pepper soup', 'Pounded yam', 'Egusi', 'Lemon tart'], 0], ['lunch', 'Day two lunch', ['Ofada rice', 'Roast chicken', 'Coleslaw'], 1]].map(([meal_type, title, items, offset], i) => ({ id: uuid('menu', i + 1), program_id: P[0], vendor_id: uuid('vendor', i === 2 ? 2 : 1), meal_type, title, items, menu_date: lagosDay(offset), is_menu_of_day: i === 1, notes: i === 1 ? 'Label the peanut-free dishes.' : null, created_by: u(4), created_at: at(-3 * DAY), updated_at: at(-DAY) }))
  T.papa_meal_orders = [[1, 'lunch', ['Jollof rice', 'Grilled croaker'], 'fulfilled'], [2, 'lunch', ['Garden egg stew', 'Mint cooler'], 'submitted'], [4, 'dinner', ['Pepper soup'], 'draft']].map(([p, meal_type, selected_items, status], i) => ({ id: uuid('order', i + 1), papa_id: papa(p), program_id: P[0], menu_id: uuid('menu', meal_type === 'lunch' ? 2 : 3), meal_type, selected_items, status, order_date: lagosDay(0), note: i === 1 ? 'No dairy, please.' : null, taken_by: u(14), taken_at: at(-(i + 1) * 50), created_at: at(-3 * HOUR), updated_at: at(-(i + 1) * 40) }))
  T.den_operations = [[P[0], 'live', 60, 3_200_000], [P[1], 'planning', 25, 900_000], [P[2], 'completed', 45, 2_100_000]].map(([program_id, status, expected_guests, budget], i) => ({ id: uuid('denop', i + 1), program_id, status, expected_guests, budget, service_notes: 'Two services a day; quiet corner by the window.', created_by: u(4), updated_by: u(4), created_at: at(-30 * DAY), updated_at: at(-DAY) }))
  T.den_floor_grants = [15].map((n, i) => ({ id: uuid('floor', i + 1), program_id: P[0], user_id: u(n), granted_by: u(4), created_at: at(-4 * DAY) }))
  T.den_shifts = [['Morning setup', -200, 60], ['Lunch service', 30, 240], ['Evening service', 300, 560], ['Day two setup', 1200, 1440]].map(([title, start, end], i) => ({ id: uuid('shift', i + 1), program_id: P[0], nest_id: uuid('nest', 4 + (i % 2)), title, starts_at: at(start), ends_at: at(end), officers_needed: 3, notes: i === 1 ? 'Bring the peanut-free labels.' : null, created_by: u(4), created_at: at(-6 * DAY), updated_at: at(-DAY) }))
  T.den_shift_members = [[1, 14, -205], [1, 15, -190], [2, 4, null], [2, 15, null], [3, 14, null]].map(([s, n, checked], i) => ({ id: uuid('smember', i + 1), shift_id: uuid('shift', s), user_id: u(n), assigned_by: u(4), checked_in_at: checked ? at(checked) : null, checked_in_by: checked ? u(n) : null, checked_out_at: null, created_at: at(-5 * DAY) }))
  T.den_inventory_items = [['Bottled water (75cl)', 'Drinks', 'bottle', 340, 100, 'Cold room'], ['Paper napkins', 'Service', 'pack', 18, 20, 'Shelf B'], ['Chafing fuel', 'Service', 'can', 0, 12, 'Shelf C'], ['Mint tea', 'Drinks', 'box', 9, 4, 'Pantry'], ['Glass tumblers', 'Tableware', 'piece', 96, 60, 'Rack 1']].map(([label, category, per, quantity, reorder_level, storage_location], i) => ({ id: uuid('stock', i + 1), name: label, category, unit: per, quantity, reorder_level, storage_location, is_active: true, notes: null, created_by: u(4), created_at: at(-50 * DAY), updated_at: at(-DAY) }))
  T.den_inventory_movements = Array.from({ length: 10 }, (_, i) => ({ id: uuid('move', i + 1), item_id: uuid('stock', (i % 4) + 1), movement_type: i % 5 === 4 ? 'receive' : 'use', change: i % 5 === 4 ? 120 : -(6 + i * 3), balance_after: 340 - i * 9, program_id: i < 5 ? P[0] : P[2], note: i === 0 ? 'Morning service' : null, created_by: u(14), created_at: at(-i * 5 * DAY - 90) }))
  T.den_inventory_reservations = [[1, 120], [5, 60]].map(([s, quantity], i) => ({ id: uuid('reserve', i + 1), item_id: uuid('stock', s), program_id: P[0], quantity, created_by: u(4), created_at: at(-4 * DAY), updated_at: at(-4 * DAY) }))
  T.den_checklist_templates = [{ id: uuid('template', 1), title: 'Den opening', description: 'Before the first guest', items: ['Lights and air conditioning on', 'Tables dressed', 'Water at every seat', 'Washrooms checked'], is_active: true, created_by: u(4), created_at: at(-60 * DAY), updated_at: at(-60 * DAY) }]
  T.den_checklists = [{ id: uuid('denlist', 1), program_id: P[0], template_id: uuid('template', 1), title: 'Den opening, day one', created_by: u(4), created_at: at(-5 * HOUR) }]
  T.den_checklist_items = T.den_checklist_templates[0].items.map((label, i) => ({ id: uuid('denitem', i + 1), checklist_id: uuid('denlist', 1), label, position: i + 1, done_at: i < 3 ? at(-(200 - i * 10)) : null, done_by: i < 3 ? u(14) : null }))
  T.den_reports = [[P[2], 'post_operation', 'submitted', 'Dawnfield Conference report'], [P[0], 'field', 'draft', 'Day one notes']].map(([program_id, report_type, status, title], i) => ({ id: uuid('denreport', i + 1), program_id, report_type, status, title, summary: 'Forty-five guests over three days, two services a day.', what_went_well: 'Service times held; the quiet corner was appreciated.', what_did_not_go_well: 'Ice ran out on day two.', lessons_learned: 'Order ice for both services.', recommendations: 'Keep a second cool box at the Den.', guest_feedback: '“The calmest room in the building.”', submitted_at: i ? null : at(-28 * DAY), created_by: u(4), created_at: at(i ? -HOUR : -29 * DAY), updated_at: at(i ? -HOUR : -28 * DAY) }))
  T.den_report_media = []
  T.den_repository_items = [['Den service guide', 'guide', 'document', 'den-service-guide.pdf'], ['Table layout, Harbour Den', 'template', 'image', 'table-layout.png'], ['Vendor contacts sheet', 'vendor', 'link', null], ['Notes on returning guests', 'other', 'note', null]].map(([title, category, kind, file_name], i) => ({ id: uuid('repo', i + 1), title, category, kind, file_name, description: 'Kept up to date by the Den team.', body: kind === 'note' ? 'Bishop Stonebridge likes the window table.' : null, external_url: kind === 'link' ? 'https://example.test/vendors' : null, storage_path: file_name ? `repository/${file_name}` : null, mime_type: null, size_bytes: file_name ? 240_000 : null, tags: ['service'], program_id: null, source_report_id: null, search: title, created_by: u(4), created_at: at(-(i + 3) * DAY), updated_at: at(-(i + 1) * DAY) }))
  T.den_guest_notes = [[1, 'preference', 'Window table, sparkling water.'], [2, 'allergy', 'No dairy at all; ask the kitchen twice.'], [4, 'lesson', 'Offer tea before the session, not after.']].map(([p, category, note], i) => ({ id: uuid('gnote', i + 1), papa_id: papa(p), program_id: P[0], category, note, created_by: u(14), created_at: at(-(i + 1) * DAY) }))
  T.den_checklist_logs = [['Pre-operation', -330, true], ['Round 2', -120, false]].map(([session, minutes, all_passed], i) => ({ id: uuid('routine', i + 1), theatre_id: hall, program_id: P[0], session, checks: ['Seats are available for all Oscars', 'Den toilets checked and toiletries available', 'Emergency exits clear'].map((label, k) => ({ label, done: all_passed || k < 2 })), all_passed, notes: all_passed ? null : 'Side exit partly blocked by a trolley; cleared.', performed_at: at(minutes), performed_by: u(11), performed_by_name: name(11) }))

  // ── Unit work ────────────────────────────────────────────────────────────
  // No programme project for compliance: ComplianceInitiatives.tsx crashes the whole page on
  // any project_type other than year_end_party, team_bonding or awards.
  const TASKS = {
    november_den: [['Confirm the dessert bar delivery', 14, 'in_progress', 120], ['Print dietary cards', 15, 'todo', 40], ['Count tumblers after breakfast', 16, 'blocked', -90], ['Brief the evening team', 4, 'todo', 260], ['Dress the window table', 14, 'done', -200]],
    tango: [['Fuel Cheetah 3 and 4', 17, 'todo', 90], ['Collect the partner vehicles', 18, 'in_progress', 30], ['Check spare tyres', 17, 'done', -300]],
    alpha: [['Two trolleys for the evening arrival', 9, 'in_progress', 70], ['Confirm the lounge booking', 3, 'todo', 200]],
    victor: [['Tape the stage-left cables', 11, 'todo', 60], ['Seat cards for Row A', 20, 'done', -400]],
    november_nest: [['Swap the towels in 503', 13, 'todo', 45]], welfare: [['Visit list for next week', 27, 'in_progress', 2 * DAY]],
    serial: [['Edit the arrival reel', 23, 'in_progress', 300]], training: [['Upload the radio etiquette slides', 29, 'todo', 3 * DAY]],
  }
  T.unit_projects = Object.keys(TASKS).map((slug, i) => ({ id: uuid('project', i + 1), unit_id: unit(slug), program_id: P[0], project_type: 'programme_operation', title: 'Harbour Light Summit', description: null, status: 'in_progress', priority: 'normal', metadata: {}, starts_at: on(0, '06:00'), ends_at: on(1, '22:00'), venue_id: null, created_by: u(1), created_at: at(-12 * DAY), updated_at: at(-DAY) }))
  T.unit_projects.push(...[['Year-end dinner', 'year_end_party', 'planning', 'high'], ['Protocol awards', 'awards', 'in_progress', 'normal'], ['Beach day for the teams', 'team_bonding', 'approved', 'low']].map(([title, project_type, status, priority], i) => ({ id: uuid('project', 30 + i), unit_id: unit('compliance'), program_id: null, project_type, title, description: 'Planned with the Welfare team.', status, priority, metadata: {}, starts_at: at((i + 1) * 9 * DAY), ends_at: null, venue_id: null, created_by: u(24), created_at: at(-20 * DAY), updated_at: at(-DAY) })))
  let taskRow = 0
  T.unit_tasks = Object.entries(TASKS).flatMap(([, tasks], i) => tasks.map(([title, n, status, due]) => ({ id: uuid('task', ++taskRow), project_id: uuid('project', i + 1), title, description: taskRow % 2 ? 'Tell the unit head when it is finished.' : null, assigned_to: u(n), status, due_at: at(due), completed_at: status === 'done' ? at(due - 20) : null, created_by: u(4), created_at: at(-3 * DAY - taskRow), updated_at: at(-HOUR) })))
  T.unit_tasks.push({ id: uuid('task', 90), project_id: uuid('project', 30), title: 'Shortlist three venues', description: null, assigned_to: u(25), status: 'in_progress', due_at: at(4 * DAY), completed_at: null, created_by: u(24), created_at: at(-4 * DAY), updated_at: at(-DAY) })

  // ── Equipment ────────────────────────────────────────────────────────────
  T.equipment = [['Wireless handheld mic', 'sound', 'available', 8], ['Lapel mic kit', 'sound', 'in_use', 4], ['Stage monitor', 'sound', 'maintenance', 2], ['Laser projector', 'projection', 'in_use', 1], ['Presentation clicker', 'projection', 'available', 3], ['Two-way radio', 'communication', 'in_use', 24]].map(([label, type, status, quantity], i) => ({ id: uuid('kit', i + 1), name: label, type, subtype: null, status, quantity, serial_number: `PRV-EQ-${200 + i}`, location: 'Harbour Hall store', program_id: P[0], assigned_to: i % 2 ? u(11) : null, additional_info: null, last_checked_at: at(-(i + 1) * HOUR), last_checked_by: u(11), created_by: u(1), created_at: at(-(50 + i) * DAY), updated_at: at(-i * HOUR) }))
  T.equipment_logs = []
  T.eo_checklist_logs = [{ id: uuid('eolog', 1), program_id: P[0], checks: Array.from({ length: 12 }, (_, i) => i < 9), all_passed: false, performed_at: at(-4 * HOUR), performed_by: u(11), performed_by_name: name(11) }]

  // ── Chat ─────────────────────────────────────────────────────────────────
  let chatRow = 0
  const say = (room, n, minutes, content, extra = {}) => ({ id: uuid('chat', ++chatRow), sender_id: u(n), content, created_at: at(-minutes), updated_at: at(-minutes), edited_at: null, deleted_at: null, deleted_by_admin: false, program_id: null, papa_id: null, team: null, mentions: [], read_by: [], attachments: null, reply_to_id: null, is_private: false, is_archived: false, flagged: false, flagged_by: null, ...room, ...extra })
  const PROGRAM = { program_id: P[0] }
  T.chat_messages = [
    say(PROGRAM, 7, 1500, 'Good evening team. Call time tomorrow is 06:00 at Gate B.'), say(PROGRAM, 10, 1490, 'Victor is confirmed, all posts covered.'), say(PROGRAM, 5, 1480, 'Six Cheetahs fuelled and washed.'),
    say(PROGRAM, 7, 300, 'Morning everyone. Doors open at 09:15.'), say(PROGRAM, 14, 285, 'The Den is ready. Breakfast is out.'), say(PROGRAM, 8, 270, 'Bishop Stonebridge has landed and is clearing now.'),
    say(PROGRAM, 3, 262, 'With him at arrivals. Two bags, moving to Cheetah 1.'), say(PROGRAM, 2, 255, 'Well done, both. Keep the greeting line short please.', { reply_to_id: uuid('chat', 6) }),
    say(PROGRAM, 19, 40, 'Heavy traffic at the toll gate, taking the wharf road instead. I will share the new ETA once we are past the junction, and please let the Nest know that the luggage car is about ten minutes behind us.'),
    say(PROGRAM, 30, 34, 'Noted. Nest informed.'), say(PROGRAM, 19, 8, 'Broken Arrow: flat tyre on the flyover. Papa is safe and already in the support vehicle.'), say(PROGRAM, 30, 6, 'Received. Cheetah 4 is on the way to you.', { mentions: [u(1), u(19)] }),
    say({ program_id: P[0], papa_id: papa(1) }, 3, 60, 'Papa would like water at room temperature on stage.'), say({ program_id: P[0], papa_id: papa(1) }, 14, 55, 'Done, two bottles at the lectern.'),
    say({ team: 'swift' }, 9, 420, 'Swift prayer line opens at 05:30.'), say({ team: 'swift' }, 8, 400, 'Thank you, I will lead.'), say({ team: 'swift' }, 18, 380, '📷 Photo', { attachments: [{ type: 'image', path: `swift/${u(18)}/team.jpg`, width: 1200, height: 800 }] }),
    say({ team: 'wisdom' }, 10, 500, 'Wisdom, remember the red ties for the evening.'), say({ team: 'strength' }, 24, 520, 'Strength, check in with me at the lounge.'),
    say({ team: 'oscar:november_den' }, 4, 180, 'Lunch service starts in half an hour. Peanut-free labels are on the counter.'), say({ team: 'oscar:november_den' }, 15, 170, 'On it.'), say({ team: 'oscar:tango' }, 5, 200, 'Drivers’ briefing at the bay in ten minutes.'), say({ team: 'oscar:alpha' }, 8, 210, 'Two more arrivals today: Oakheart and Solvang-Adeyemi.'),
    say({ program_id: P[0], team: 'music_ministers' }, 21, 90, 'Sound check for the Quiet Choir is at 16:30.'),
  ]
  T.message_reactions = [[6, 2, '🙏'], [6, 7, '🙏'], [7, 1, '👍'], [12, 5, '👍']].map(([m, n, emoji], i) => ({ id: uuid('react', i + 1), message_id: uuid('chat', m), user_id: u(n), emoji, created_at: at(-200) }))
  T.chat_message_reads = T.chat_messages.flatMap((row, i) => OFFICERS.filter(([n]) => n > 6 && (n + i) % 3).map(([n]) => ({ message_id: row.id, user_id: u(n), read_at: at(-1) })))
  for (const n of [1, 2, 3, 4, 5, 6]) for (const row of T.chat_messages.slice(0, 9)) T.chat_message_reads.push({ message_id: row.id, user_id: u(n), read_at: at(-30) })
  T.chat_room_memberships = [{ id: uuid('cmember', 1), program_id: P[0], papa_id: null, user_id: u(20), added_by: u(1), created_at: at(-9 * DAY) }]
  T.chat_room_removals = []
  T.chat_music_room_members = []

  // ── Alerts, missions, approvals ──────────────────────────────────────────
  const everyone = [1, 2, 3, 4, 5, 6]
  let noteRow = 0
  const notify = (n, type, title, message, minutes, extra = {}) => ({ id: uuid('note', ++noteRow), user_id: u(n), type, title, message, channel: 'push', status: 'sent', is_read: false, read_at: null, journey_id: null, metadata: {}, created_at: at(-minutes), sent_at: at(-minutes), delivered_at: at(-minutes), ...extra })
  T.notifications = everyone.flatMap(n => [
    notify(n, 'announcement', 'Doors open at 09:15', 'Please be at your post by 08:30.', 300, { is_read: n % 2 === 0 }), notify(n, 'birthday_reminder', 'Birthdays today', `${name(14)} and ${name(26)} celebrate today.`, 420, { is_read: true }), notify(n, 'info', 'Your profile is complete', 'Thank you for keeping your details up to date.', 3 * DAY, { is_read: true }),
  ])
  T.notifications.push(
    ...[1, 2].flatMap(n => [notify(n, 'broken_arrow', 'Broken Arrow: Pastor Mateo Ferrowyn', 'Flat tyre on the flyover. Papa is safe.', 8, { journey_id: journey(5) }), notify(n, 'call_sign', 'Chapman: Dr. Ingrid Solvang-Adeyemi', 'Arrived at the Theatre gate.', 18, { journey_id: journey(3) })]),
    notify(3, 'assignment', 'New assignment: Bishop Emeka Stonebridge', 'Theatre to Marigold Suites this evening.', 50, { journey_id: journey(7) }), notify(4, 'info', 'Task due soon', 'Brief the evening team', 25, { metadata: { kind: 'unit_task_due', unit_slug: 'november_den' } }),
  )
  T.mission_requests = [{ id: uuid('mission', 1), program_id: P[1], title: 'Rivergate Leaders’ Retreat', message: 'Can you serve on all three days?', audience: 'all', deadline: at(3 * DAY), status: 'open', is_test: false, created_by: u(2), created_at: at(-DAY) }, { id: uuid('mission', 2), program_id: P[0], title: 'Harbour Light Summit', message: 'Two full days, call time 06:00.', audience: 'all', deadline: at(-10 * DAY), status: 'closed', is_test: false, created_by: u(2), created_at: at(-20 * DAY) }]
  T.mission_responses = [[2, 3, 'yes'], [2, 19, 'yes'], [2, 20, 'yes'], [2, 21, 'yes'], [2, 16, 'yes'], [2, 27, 'no'], [1, 8, 'yes'], [1, 10, 'yes'], [1, 14, 'no'], [1, 17, 'yes']].map(([m, n, response], i) => ({ id: uuid('response', i + 1), request_id: uuid('mission', m), user_id: u(n), response, note: response === 'no' ? 'Travelling that week.' : null, responded_at: at(-(i + 1) * 90) }))
  T.mission_request_recipients = OFFICERS.map(([n]) => ({ request_id: uuid('mission', 1), user_id: u(n) }))
  T.password_reset_requests = [[13, 'pending', -35], [23, 'approved', -DAY], [27, 'completed', -6 * DAY]].map(([n, status, minutes], i) => ({ id: uuid('reset', i + 1), user_id: u(n), email: T.users[n - 1].email, status, requested_at: at(minutes), created_at: at(minutes), updated_at: at(minutes), expires_at: at(minutes + DAY), approved_at: status === 'pending' ? null : at(minutes + 20), approved_by: status === 'pending' ? null : u(1), completed_at: status === 'completed' ? at(minutes + 40) : null, rejected_at: null, rejected_by: null, rejection_reason: null, reset_token: `preview-${i}`, ip_address: '192.0.2.10', user_agent: 'Preview browser' }))

  // ── Meetings ─────────────────────────────────────────────────────────────
  const meeting = (n, title, audience_kind, audience_value, mode, start, length, status, extra = {}) => ({ id: uuid('meeting', n), title, audience_kind, audience_value, mode, platform: mode === 'in_person' ? null : 'zoom', join_url: mode === 'in_person' ? null : 'https://example.test/meeting', venue: mode === 'online' ? null : 'Harbour Hall, Room 3', starts_at: at(start), ends_at: at(start + length), check_in_code: 'PRV234', status, notes: null, created_by: u(1), created_at: at(-5 * DAY), closed_at: status === 'closed' ? at(start + length + 20) : null, closed_by: null, ...extra })
  T.meetings = [
    meeting(1, 'Summit daily briefing', 'general', null, 'hybrid', -10, 60, 'scheduled', { notes: 'Bring your radio.' }), meeting(2, 'Swift team catch-up', 'team', 'swift', 'online', 5 * HOUR, 45, 'scheduled'), meeting(3, 'Den service review', 'oscar', 'november_den', 'in_person', DAY + 120, 60, 'scheduled'),
    meeting(4, 'Monthly general meeting', 'general', null, 'in_person', -9 * DAY, 90, 'closed'), meeting(5, 'Drivers’ briefing', 'oscar', 'tango', 'in_person', -3 * DAY, 30, 'closed'), meeting(6, 'Wisdom prayer hour', 'team', 'wisdom', 'online', -2 * DAY, 60, 'cancelled'),
  ]
  T.meeting_attendance = OFFICERS.filter(([n]) => n % 4).map(([n], i) => ({ meeting_id: uuid('meeting', 4), user_id: u(n), status: i % 6 === 5 ? 'late' : 'present', channel: 'in_person', method: 'code', checked_in_at: at(-9 * DAY + i), marked_by: null, note: null }))
  T.meeting_attendance.push(...[7, 8, 10, 14, 30].map((n, i) => ({ meeting_id: uuid('meeting', 1), user_id: u(n), status: i === 4 ? 'joined' : 'present', channel: i === 4 ? 'online' : 'in_person', method: i === 4 ? 'join_link' : 'code', checked_in_at: at(-8 + i), marked_by: null, note: null })), ...[5, 17].map(n => ({ meeting_id: uuid('meeting', 5), user_id: u(n), status: 'present', channel: 'in_person', method: 'code', checked_in_at: at(-3 * DAY), marked_by: null, note: null })))

  // ── Training, compliance, welfare, serial, finance, recognition ──────────
  T.training_schedules = [['Radio etiquette', 'training', 3, '10:00', 'all_members'], ['Welcoming new officers', 'orientation', 8, '14:00', 'all_members'], ['Airport escort drill', 'training', 15, '09:00', 'target_unit'], ['Conflict and calm', 'training', -12, '10:00', 'all_members'], ['Summit briefing', 'briefing', -1, '17:00', 'all_members']].map(([topic, session_type, day, start_time, visibility], i) => ({ id: uuid('training', i + 1), topic, session_type, description: 'Practical session with a short quiz.', session_date: lagosDay(day), start_time, end_time: `${Number(start_time.slice(0, 2)) + 2}:00`, location: 'Harbour Hall, Room 3', speakers: [name(28), name(7)].slice(0, i % 2 + 1), resources: [], visibility, target_unit_id: visibility === 'target_unit' ? unit('alpha') : null, broadcast_sent_at: i === 0 ? at(-DAY) : null, created_by: u(28), created_at: at(-20 * DAY + i), updated_at: at(-2 * DAY) }))
  T.training_attendance = OFFICERS.slice(0, 14).map(([n], i) => ({ id: uuid('attend', i + 1), training_schedule_id: uuid('training', 4), user_id: u(n), status: ['present', 'present', 'late', 'absent'][i % 4], checked_in_at: at(-12 * DAY), checked_in_by: u(28), notes: null, created_at: at(-12 * DAY), updated_at: at(-12 * DAY) }))
  T.training_courses = [['Foundations of protocol', 55, 'published'], ['Driving a convoy', 35, 'published'], ['Hosting with grace', 40, 'draft']].map(([title, estimated_minutes, status], i) => ({ id: uuid('course', i + 1), title, description: 'Short lessons you can finish in an evening.', estimated_minutes, status, visibility: 'all_members', target_unit_id: null, created_by: u(28), created_at: at(-(30 + i) * DAY), updated_at: at(-3 * DAY) }))
  T.training_lessons = [[1, 'What protocol is for', 12], [1, 'Reading the room', 18], [1, 'Call signs in practice', 25], [2, 'Spacing and signals', 20], [2, 'When something breaks', 15]].map(([c, title, duration_minutes], i) => ({ id: uuid('lesson', i + 1), course_id: uuid('course', c), title, description: null, duration_minutes, is_required: true, sort_order: i + 1, youtube_video_id: 'PREVIEW0000', created_at: at(-29 * DAY), updated_at: at(-29 * DAY) }))
  T.training_lesson_progress = everyone.flatMap(n => [1, 2].map(l => ({ id: uuid('progress', n * 10 + l), lesson_id: uuid('lesson', l), user_id: u(n), percent_complete: l === 1 ? 100 : 45, watched_seconds: l === 1 ? 720 : 480, video_duration_seconds: 1080, completed_at: l === 1 ? at(-4 * DAY) : null, completion_method: l === 1 ? 'watch_threshold' : null, last_watched_at: at(-DAY), created_at: at(-5 * DAY), updated_at: at(-DAY) })))
  T.training_course_assignments = everyone.map((n, i) => ({ id: uuid('cassign', i + 1), course_id: uuid('course', 1), user_id: u(n), status: 'in_progress', due_at: at(10 * DAY), assigned_by: u(28), created_at: at(-9 * DAY), updated_at: at(-DAY) }))
  T.training_evaluations = [[6, 'assigned', null], [1, 'completed', 88]].map(([n, status, score], i) => ({ id: uuid('eval', i + 1), subject_user_id: u(n), evaluator_id: u(28), training_schedule_id: uuid('training', 4), member_stage: 'existing', status, score, due_at: at(6 * DAY), responses: {}, feedback: score ? 'Clear on the radio, steady under pressure.' : null, strengths: score ? 'Listening' : null, growth_areas: score ? 'Delegate sooner' : null, submitted_at: score ? at(-3 * DAY) : null, created_at: at(-9 * DAY), updated_at: at(-DAY) }))
  T.oscar_documents = [['Convoy etiquette', 'sop', 'tango', 'Keep two car lengths. The lead car sets the pace.\n\n1. Confirm the route.\n2. Check the radios.\n3. Leave together.'], ['On and off duty', 'code_of_conduct', 'all', 'Be early, be kind, be discreet. Never share a guest’s plans.'], ['Den table service', 'sop', 'november_den', 'Serve from the left, clear from the right. Ask before refilling.']].map(([title, doc_type, oscar, content], i) => ({ id: uuid('doc', i + 1), title, doc_type, oscar, content, managed_by_training: true, created_by: u(28), created_at: at(-(i + 10) * DAY), updated_at: at(-(i + 2) * DAY) }))

  T.compliance_posts = [['outfit_of_day', 'Navy and gold', lagosDay(0), ['navy-gold.svg']], ['outfit_of_day', 'Charcoal with a red tie', lagosDay(1), ['charcoal.svg']], ['grooming', 'Lapel pins sit on the left', null, []], ['general_outfit', 'Travel day smart casual', null, ['travel.svg', 'travel-2.svg']]].map(([post_type, title, event_date, image_paths], i) => ({ id: uuid('cpost', i + 1), post_type, title, event_date, image_paths, body: 'Ironed, polished and comfortable enough for a long day.', program_id: P[0], created_by: u(24), created_at: at(-(i + 1) * 9 * HOUR), updated_at: at(-(i + 1) * 9 * HOUR) }))
  const items = ['haircut', 'manicure', 'hygiene', 'dress_code', 'apparel_spec', 'black_shoes', 'jewellery', 'makeup', 'clean_apparel']
  T.compliance_inspections = [[1, 100, 'compliant', []], [6, 89, 'minor', ['black_shoes']], [17, 67, 'non_compliant', ['dress_code', 'black_shoes', 'haircut']], [3, 100, 'compliant', []]].map(([n, score, outcome, failed], i) => ({ id: uuid('cinspect', i + 1), officer_id: u(n), inspector_id: u(24), program_id: P[0], inspected_on: lagosDay(-i), checklist: Object.fromEntries(items.map(key => [key, failed.includes(key) ? 'fail' : 'pass'])), score, outcome, notes: failed.length ? 'Spoke kindly; will re-check tomorrow.' : null, follow_up_due: failed.length ? lagosDay(1) : null, officer_comment: null, acknowledged_at: i === 0 ? at(-HOUR) : null, created_at: at(-i * DAY - 100), updated_at: at(-i * DAY - 100) }))
  T.compliance_award_categories = [['Best dressed team', 'judging'], ['Quiet excellence', 'open']].map(([label, status], i) => ({ id: uuid('ccat', i + 1), project_id: uuid('project', 31), name: label, description: 'Chosen by the unit heads.', status, created_at: at(-(9 - i) * DAY), updated_at: at(-DAY) }))
  T.compliance_award_nominees = [[1, 14], [1, 20], [2, 9]].map(([c, n], i) => ({ id: uuid('cnominee', i + 1), category_id: uuid('ccat', c), nominee_user_id: u(n), nominee_name: name(n), reason: 'Always ready before the call time.', status: 'nominated', is_winner: false, created_by: u(24), created_at: at(-(5 - i) * DAY), updated_at: at(-DAY) }))
  T.compliance_recognitions = [[20, 'best_dressed', 'Best dressed, Dawnfield'], [9, 'commendation', 'Commended for the midnight arrival']].map(([n, award_type, title], i) => ({ id: uuid('recog', i + 1), officer_id: u(n), award_type, title, citation: 'Calm, courteous and exactly on time.', awarded_by: u(24), awarded_on: lagosDay(-20 + i), program_id: P[2], nominee_id: null, visibility: 'public', created_at: at(-(20 - i) * DAY), updated_at: at(-(20 - i) * DAY) }))

  T.welfare_cases = [['Hospital visit', 'visit', 'open', 'team', 13], ['Food parcels', 'charity', 'planned', 'all_members', null], ['Support after a flood', 'member_support', 'in_progress', 'welfare_only', 23]].map(([title, case_type, status, privacy, target], i) => ({ id: uuid('case', i + 1), title, case_type, status, privacy, target_user_id: target ? u(target) : null, beneficiary_name: target ? null : 'Lantern Street families', assigned_to: u(27), description: 'Call before visiting.', event_at: at((i + 1) * DAY), created_by: u(26), created_at: at(-(i + 1) * DAY), updated_at: at(-HOUR) }))
  T.welfare_celebrations = [['birthday', 14, `Happy birthday, ${name(14).split(' ')[0]}`, 0], ['wedding', 11, 'Wedding of Femi and Tola', 13]].map(([celebration_type, n, title, day], i) => ({ id: uuid('celebrate', i + 1), celebration_type, target_user_id: u(n), celebrant_name: name(n), title, message: 'From all of us, with thanks and joy.', event_date: lagosDay(day), status: i ? 'draft' : 'published', published_at: i ? null : at(-6 * HOUR), announcement_id: null, created_by: u(26), created_at: at(-2 * DAY), updated_at: at(-6 * HOUR) }))
  T.prayer_campaigns = [{ id: uuid('campaign', 1), title: 'Summit prayer chain', description: 'One hour each, day and night.', kind: 'prayer_chain', status: 'active', program_id: P[0], training_schedule_id: null, starts_at: on(0, '00:00'), ends_at: on(1, '23:59'), timezone: 'Africa/Lagos', created_by: u(26), created_at: at(-7 * DAY), updated_at: at(-DAY) }]
  T.prayer_slots = [-90, -30, 30, 90, 150].map((start, i) => ({ id: uuid('slot', i + 1), campaign_id: uuid('campaign', 1), label: `Watch ${i + 1}`, start_at: at(start), end_at: at(start + 60), status: i === 0 ? 'completed' : i === 1 ? 'active' : 'scheduled', subject_user_id: null, team_name: ['strength', 'wisdom', 'swift'][i % 3], notes: null, created_at: at(-7 * DAY), updated_at: at(-DAY) }))
  T.prayer_slot_members = [[1, 26], [2, 27], [2, 1], [3, 6]].map(([s, n], i) => ({ id: uuid('slotmember', i + 1), slot_id: uuid('slot', s), user_id: u(n), assigned_by: u(26), created_at: at(-6 * DAY) }))

  T.media_assets = [['Arrival at dawn', 'arrival', 'posted'], ['Harbour Hall before doors', 'theatre', 'edited'], ['The luggage line', 'bts', 'raw'], ['Quiet Choir rehearsal', 'theatre', 'editing'], ['Pick-up bay', 'pickup', 'raw'], ['At the Eagle Square', 'eagle_square', 'edited']].map(([title, category, status], i) => ({ id: uuid('media', i + 1), title, caption: 'Shot on the first morning.', category, status, media_type: 'image', storage_path: `summit/shot-${i + 1}.svg`, papa_id: null, program_id: P[0], instagram_url: status === 'posted' ? 'https://example.test/post' : null, taken_at: at(-(i + 2) * HOUR), uploaded_by: u(23), created_at: at(-(i + 1) * HOUR), updated_at: at(-(i + 1) * HOUR) }))
  T.finance_documents = [['Summit budget, final', 'budget', 420_000], ['Vehicle hire invoice', 'invoice', 96_000], ['Den receipts, day one', 'receipt', 1_800_000], ['Dawnfield closing report', 'report', 640_000]].map(([title, category, file_size], i) => ({ id: uuid('finance', i + 1), title, category, file_size, file_name: `${title.toLowerCase().replace(/[^a-z]+/g, '-')}.pdf`, storage_path: `finance/doc-${i + 1}.pdf`, notes: i === 1 ? 'Awaiting a second signature.' : null, period: 'Summit', program_id: i === 3 ? P[2] : P[0], uploaded_by: u(1), created_at: at(-(i + 1) * 20 * HOUR) }))

  T.award_categories = [['Officer of the year', 'voting'], ['Newcomer of the year', 'nominating'], ['Best convoy', 'closed']].map(([label, status], i) => ({ id: uuid('award', i + 1), year, name: label, description: 'Open to every active officer.', status, winner_user_id: status === 'closed' ? u(18) : null, created_by: u(1), created_at: at(-(30 - i) * DAY), updated_at: at(-DAY) }))
  T.award_nominees = [[1, 3], [1, 14], [1, 20], [2, 15], [3, 18]].map(([a, n], i) => ({ id: uuid('nominee', i + 1), category_id: uuid('award', a), user_id: u(n), reason: 'Served on every programme this year.', evidence: { year, score: 40 - i * 4 }, nominated_by: u(1), created_at: at(-(9 - i) * DAY) }))
  T.award_votes = [[7, 3], [8, 3], [9, 14], [10, 20], [11, 3]].map(([by, forN], i) => ({ id: uuid('vote', i + 1), category_id: uuid('award', 1), voter_id: u(by), nominee_user_id: u(forN), created_at: at(-DAY), updated_at: at(-DAY) }))
  T.unit_ratings = T.units.flatMap((row, i) => [7, 8, 9].map((by, k) => ({ id: uuid('urating', i * 10 + k), unit_id: row.id, rater_id: u(by), year, rating: 3 + ((i + k) % 3), comment: k ? null : 'Always prepared.', created_at: at(-5 * DAY), updated_at: at(-5 * DAY) })))

  T.audit_logs = [['update', 'journeys', 'Journey status set to Broken Arrow', 19, 8], ['create', 'papas', 'Papa Mateo Ferrowyn added', 1, 130], ['update', 'cheetahs', 'Cheetah 5 sent to maintenance', 5, 300], ['login', 'auth', 'Signed in', 7, 340], ['delete', 'program_menus', 'Removed a duplicate menu', 4, 700], ['create', 'title_assignments', `${name(20)} made Delta Oscar`, 1, 900], ['update', 'users', 'Phone number changed', 13, 1500], ['logout', 'auth', 'Signed out', 9, 1700]]
    .map(([action, target_type, description, n, minutes], i) => ({ id: uuid('audit', i + 1), action, target_type, entity_type: target_type, target_id: uuid('audit', 500 + i), entity_id: null, description, changes: action === 'update' ? { status: { from: 'idle', to: 'maintenance' } } : null, metadata: {}, user_id: u(n), user_email: T.users[n - 1].email, user_role: T.users[n - 1].role, status: 'success', ip_address: '192.0.2.10', user_agent: 'Preview browser', created_at: at(-minutes) }))
  return T
}

/** Views, computed from the tables on every read. */
export const VIEWS = {
  papas_basic: T => T.papas.filter(row => !row.is_deleted).map(({ id, full_name, title, profile_photo_url, program_id, is_music_minister }) => ({ id, full_name, title, profile_photo_url, program_id, is_music_minister })),
  current_title_assignments: T => T.title_assignments.filter(row => row.is_active).map(row => {
    const user = T.users.find(u => u.id === row.user_id), title = T.official_titles.find(t => t.id === row.title_id), program = T.programs.find(p => p.id === row.program_id)
    return { id: row.id, user_id: row.user_id, program_id: row.program_id, title_id: row.title_id, is_active: true, assigned_at: row.assigned_at, assigned_by: row.assigned_by, assigned_by_name: T.users.find(u => u.id === row.assigned_by)?.full_name ?? null, full_name: user?.full_name, email: user?.email, title_name: title?.name, title_code: title?.code, unit: title?.unit, is_fixed: title?.is_fixed, is_team_lead: title?.is_team_lead, program_name: program?.name ?? null }
  }),
  audit_logs_readable: T => T.audit_logs.map(row => {
    const user = T.users.find(u => u.id === row.user_id)
    return { id: row.id, action: row.action, target_type: row.target_type, target_id: row.target_id, description: row.description, changes: row.changes, metadata: row.metadata, created_at: row.created_at, user_id: row.user_id, user_email: row.user_email, user_role: row.user_role, user_full_name: user?.full_name ?? null, user_oscar: user?.oscar ?? null }
  }),
  nests_with_amenities: T => T.nests.map(row => ({ ...row, amenities: T.nest_amenities.filter(a => a.nest_id === row.id).map(a => a.amenity) })),
  eagle_squares_with_flights: T => T.eagle_squares.map(row => ({ ...row, arriving_flights: [], departing_flights: [] })),
}
