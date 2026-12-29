'use client'

import { Suspense, useState, useMemo, useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Input } from '@/components/ui/input'
import { PageHeader } from '@/components/ui/page-header'
import { Skeleton } from '@/components/ui/skeleton'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
    BookOpen, Search, ChevronRight, Shield, Car, Plane, Hotel, Users,
    Radio, Zap, MapPin, FileText, AlertTriangle, ClipboardList, Mic,
    Clock, CheckSquare, Navigation, Volume2, Landmark, Lock, Star,
    ChevronDown, Info, Terminal, RefreshCw, ScrollText
} from 'lucide-react'
import { cn, isAdmin as hasAdminAccess } from '@/lib/utils'
import { useMyUnitMemberships } from '@/hooks/useUnitAccess'
import { memberUnitSlugs } from '@/lib/unit-access'
import { subsectionMatches, type SubSection } from '@/app/(dashboard)/sop/sop-search'
import { MIN_ROUNDS, VICTOR_ROUTINE_ITEMS } from '@/components/theatre/DenChecklist'

// ─── Types ────────────────────────────────────────────────────────────────────
type SOPSection = {
    id: string; title: string; icon: React.ComponentType<any>; color: string; bg: string;
    badge: string; roleGate?: string[]; subsections: SubSection[]
}

// ─── SOP Content (from official TCNP SOP Manual) ─────────────────────────────
const SOP_SECTIONS: SOPSection[] = [
    {
        id: 'call-signs',
        title: 'Protocol Call Signs',
        icon: Radio,
        color: 'text-blue-500', bg: 'bg-blue-500/10',
        badge: 'TCNP.01.01',
        subsections: [
            {
                heading: 'Objective',
                body: 'To ensure that communications on all operations are secure. All team members must use only approved call signs during active operations. Sensitive information must never be spoken plainly over radio or open channels.',
            },
            {
                heading: 'Principal & Location Call Signs',
                table: {
                    cols: ['Call Sign', 'Meaning'],
                    rows: [
                        ['Prof', 'Senior Pastor'],
                        ['Duchess', 'Senior Pastor\'s Wife'],
                        ['Papa(s) / Mama(s)', 'Guest minister(s) for any program'],
                        ['Theatre', 'Any church location / venue'],
                        ['Den', 'Main church lounge'],
                        ['Mount Sinai', 'The pulpit'],
                        ['Nest', 'Hotel(s) where guests are accommodated'],
                        ['Cave', 'Hotel room(s) assigned for any movement'],
                        ['Eagle Square', 'Airport / landing strip for aircraft arrivals'],
                        ['Eagle', 'Aircraft used for transportation'],
                        ['School', 'The church office'],
                    ],
                },
            },
            {
                heading: 'Oscar (Unit) Call Signs',
                table: {
                    cols: ['Call Sign', 'Full Name', 'Responsibility'],
                    rows: [
                        ['TCNP', 'The Covenant Nation Protocol', 'Entire Protocol Department / Unit'],
                        ['Captain', '—', 'Head of Department of TCNP'],
                        ['HOD', 'Head of Department', 'Head of protocol unit of The Covenant Nation'],
                        ['HOP', 'Head of Operations', 'Protocol member overseeing an entire operation'],
                        ['Tango Oscar (TO)', 'Transport Officer', 'Overseeing vehicular adequacy and all Cheetahs'],
                        ['Echo Oscar (EO)', 'Equipment Officer', 'Ensuring all tools/equipment are optimally functional'],
                        ['Victor Oscar (VO)', 'Venue Officer', 'Smooth operations at the event venue'],
                        ['November Oscar (NO)', 'Nest Officer', 'Flawless reception at the hotels'],
                        ['Alpha Oscar (AO)', 'Eagle Square Officer', 'Flawless reception at the Eagle Squares/airports'],
                        ['Delta Oscar (DO)', 'Duty Officer', 'Protocol officer attached to a principal during an operation'],
                        ['Tango Uniform (TU)', 'Traffic Unit', 'The traffic unit of The Covenant Nation'],
                        ['Mike Uniform (MU)', 'Media Unit', 'The media unit of The Covenant Nation'],
                    ],
                },
            },
            {
                heading: 'Vehicle & Transit Call Signs',
                table: {
                    cols: ['Call Sign', 'Meaning'],
                    rows: [
                        ['Cheetah', 'Vehicle assigned for transporting guests/principals'],
                        ['ETA', 'Estimated Time of Arrival for any movement'],
                        ['ETD', 'Estimated Time of Departure for any movement'],
                    ],
                },
            },
            {
                heading: 'Journey Status Call Signs',
                table: {
                    cols: ['Call Sign Code', 'Meaning / When to Use'],
                    rows: [
                        ['Vanguard', 'At Eagle Square, waiting for Papa’s flight to land'],
                        ['First Course', 'Departure from Nest (hotel) to Theatre (venue)'],
                        ['Dessert', 'Departure from Theatre back to Nest'],
                        ['Cocktail', 'Principal currently in transit'],
                        ['Blue Cocktail', 'Mild traffic — slight delay expected'],
                        ['Red Cocktail', 'Heavy traffic — significant delay'],
                        ['Re-order', 'Route change in progress'],
                        ['Chapman', 'Principal arrived at Theatre gate'],
                        ['Arrived', 'Reached the destination of this trip'],
                        ['Broken Arrow', 'Emergency — major road/security incident. Triggers system-wide alert'],
                    ],
                },
            },
        ],
    },
    {
        id: 'prerequisites',
        title: 'Prerequisites & Etiquette',
        icon: Shield,
        color: 'text-primary', bg: 'bg-primary/10',
        badge: 'TCNP.01.02',
        subsections: [
            {
                heading: 'Personal Grooming',
                list: [
                    'All Protocol Members must maintain decent haircut / style',
                    'All POs must be well manicured and pedicured',
                    'All POs must maintain good personal hygiene at all times',
                ],
            },
            {
                heading: 'Dress Code',
                list: [
                    'Dress code is as determined for each event',
                    'Each member SHALL have the minimum specified numbers of on-duty apparels',
                    'On-duty apparels must be the same type and kind — made by approved TCNP stylists',
                    'Apparels shall include comfortable black shoes for all POs',
                    'Heavy jewelry is unacceptable',
                    'Make-up SHALL be moderate for all female POs',
                    'Apparels SHALL be clean at all times',
                ],
            },
            {
                heading: 'Communication Standards',
                list: [
                    'All POs SHALL know the VISION OF THE COVENANT NATION',
                    'All POs SHALL enunciate the VISION precisely and concisely without ambiguities',
                    'All POs SHALL enunciate the fundamentals of the CHRISTIAN FAITH as believed in The Covenant Nation without ambiguities',
                    'All POs SHALL enunciate the VISION of the program precisely',
                    'All POs SHALL maintain good communication skills in relation to operations',
                    'All external communications shall be through the HOD via team leaders — line communication must be maintained',
                ],
            },
            {
                heading: 'Arrival Routine Checklist (Cheetah)',
                list: [
                    'Vanity Packs',
                    'Air Fresheners (in each Cheetah)',
                    'Torch',
                    'Umbrellas and Rain Coats (Rainy Season)',
                    'Cooling Bags (1 in each Cheetah)',
                    'Communication Radios (as required)',
                    'Program Brochures',
                    'Appropriate Music CD',
                    'Mints and Sweets (suitably placed for Principals)',
                    'Water (minimum 2 bottles)',
                    'Soda (3 different bottles)',
                ],
            },
            {
                heading: 'Departure Routine Checklist (Cheetah)',
                list: [
                    'Vanity Pack (Handkerchiefs, Sanitizers, Mirrors)',
                    'Torch',
                    'Umbrellas and Rain Coats (Rainy Season)',
                    'Air Fresheners (in each Cheetah)',
                    'Cooling Bags (1 in each Cheetah)',
                    'Communication Radios (as required)',
                    'Program Brochures',
                    'Appropriate Music CD',
                    'Mints and Sweets (suitably placed for Papas)',
                    'Water (minimum 2 bottles)',
                    'Soda (3 different bottles)',
                ],
            },
        ],
    },
    {
        id: 'responsibilities',
        title: 'Oscar Responsibilities',
        icon: Users,
        color: 'text-green-500', bg: 'bg-green-500/10',
        badge: 'TCNP.01.03',
        subsections: [
            {
                heading: 'HOD — Head of Department',
                body: 'Responsible for overall coordination, communication with Double Papa and School. The HOD communicates with external stakeholders and ensures all officers are briefed on their roles before operations. The HOD liaises with command center for timely dissemination of mission-critical information.',
            },
            {
                heading: 'TO — Tango Oscar (Transport Officer)',
                body: 'Responsible for ensuring the required numbers of Cheetahs are available and in good condition, with all prerequisites in place. The TO coordinates drivers, obtains route information, and designs route mapping. The TO may also drive the utility vehicle serving as the backup vehicle.',
            },
            {
                heading: 'EO — Echo Oscar (Equipment Officer)',
                body: 'Responsible for all communication equipment and lighting aids, ensuring their optimal functionality during and after all routines.',
            },
            {
                heading: 'NO — November Oscar (Nest Officer)',
                body: 'Responsible for ensuring hotel keys are collected, rooms pre-checked and correctly assigned, and that Papas are checked into appropriately reserved rooms. November (Nest) officers welcome guests and coordinate hospitality needs during operations, including at the Den.',
            },
            {
                heading: 'VO — Victor Oscar (Venue Officer)',
                body: 'Responsible for securing seating arrangements, ensuring seamless Theatre operations, coordinating with Delta Oscars on seating, liaising with Tango Uniform for traffic, and ensuring appropriateness of all venue facilities (toilets, VIP lounges). Also liaises with Mike Uniform regarding microphones and media equipment.',
            },
            {
                heading: 'AO — Alpha Oscar (Airport / Eagle Square Officer)',
                body: 'Responsible for flight information. Coordinates arrangements with security agencies in conjunction with the HOD at the Eagle Square to receive Papas. Ensures all bags and baggage are properly tagged.',
            },
            {
                heading: 'DO — Delta Oscar (Duty Officer)',
                body: 'Protocol officer directly attached to a principal (Papa/Mama) for the entire duration of an operation. The DO handles everything from reception, hotel check-in, transit briefing, Theatre attendance, and departure — always ensuring the principal has everything they need.',
            },
        ],
    },
    {
        id: 'operations-procedures',
        title: 'Operations Procedures',
        icon: ClipboardList,
        color: 'text-orange-500', bg: 'bg-orange-500/10',
        badge: 'TCNP.01.04',
        subsections: [
            {
                heading: 'Arrival Routines',
                list: [
                    'Get flight information 1 week before arrival — HOD / AO',
                    'All arrival routine arrangements with SSS & FAAN must be finalized 24hrs to ETA — HOD / AO',
                    'TO must coordinate with HOD/AO to ensure required Cheetah(s) are available at least 24hrs to ETA',
                    'AO/HOD confirm immigration formalities with Eagle Square ODS 12hrs and again 6hrs to ETA',
                    'AOs must arrive at the Eagle Square at least 2hrs to ETA — confirm actual ETA from airline authorities and ensure prerequisites (radios) are operational',
                    'TO ensures orientation of drivers and escorts + route arrangement is coordinated 1hr to ETA',
                    'On Eagle landing: AO coordinates bag/baggage tagging at arrival lounge and communicates for transport',
                ],
            },
            {
                heading: 'November (Nest) Guest Reception Routine',
                list: [
                    'NOs must be at the Nest at least 30 minutes to ETA of Eagle',
                    'NO confirms with School on Nest arrangements',
                    'NO communicates with AO to confirm Eagle\'s landing',
                    'NO coordinates Cave inspection (cleanliness etc.) and confirms to AO for baggage tagging',
                    'NO ensures Biscuits are placed in Caves on Eagle\'s landing',
                    'AO communicates to NO at intervals with transport updates and approach positioning',
                    'NOs are responsible for reception of Papas at Nest',
                    'Deltas ensure their Papa\'s bags/baggage are delivered to the appropriate Caves',
                ],
            },
            {
                heading: 'Event Routines',
                list: [
                    'VOs and Deltas shall be at Theatre and Nest respectively 45 minutes to program commencement — for prayer and briefing',
                    'HOD shall communicate ETD for Theatre to all Deltas',
                    'TO communicates Cheetah arrangements to Deltas 30 minutes before program commencement',
                    'VO communicates seating arrangement, entry points, confirms protocol lounge and conveniences',
                    'VO communicates to Deltas the arrival routine (proceeding to Theatre or protocol lounge)',
                    'Deltas communicate departure from Nest to VO and ETA to Theatre — request entry assistance',
                    'VOs ensure seamless entry and assist in reception of Papas at Theatre',
                    'VO is RESPONSIBLE for APPROPRIATE SEATING ARRANGEMENT',
                    'VOs ensure seat reservation for all Deltas',
                    'VO coordinates departure in liaison with TO for seamless exit',
                ],
            },
        ],
    },
    {
        id: 'journey-management',
        title: 'Journey Management (Tango Oscar)',
        icon: Car,
        color: 'text-teal-500', bg: 'bg-teal-500/10',
        badge: 'TCNP.01.05',
        subsections: [
            {
                heading: 'Operational Level Agreements',
                list: [
                    'All Cheetahs must have a mileage not exceeding 35,000 miles',
                    'Situation reports must be given every 3 minutes',
                    'Delta Oscars shall obtain confirmation of vehicle inspection before each operation',
                ],
            },
            {
                heading: 'FLOWER Vehicle Inspection Checklist (48hrs & daily)',
                list: [
                    'F — Fuel: Ascertain fuel consumption',
                    'L — Light: Ensure all lights are functioning / replace blown bulbs',
                    'O — Oil level: Confirm oil levels are optimal',
                    'W — Water: Ascertain water consumption, check for leaks, confirm windshield washer fluid is available',
                    'E — Electrics: Ensure no electrical faults, batteries are optimal; run car in stationary position',
                    'R — Rubber: Ensure tyres are within stipulated shelf life and correctly pressurized',
                ],
            },
            {
                heading: 'Route Audit Requirements',
                list: [
                    'Review all routes to and from Nest/Theatres for road conditions',
                    'Identify Potholes, Diversions, and Alternative routes',
                    'Identify Safe havens and Extraction points',
                    'Identify Detour points (for route changes)',
                    'Calculate ETA in normal conditions and ETA in Traffic situations',
                    'Identify Traffic Conditions and resolution steps for road incidents',
                    'Complete a route audit report and communicate findings to Captain',
                    'Communicate preferred routes to Delta Oscars',
                ],
            },
            {
                heading: 'Principal Briefing Script',
                highlight: 'Use this script when briefing the principal before departure',
                script: [
                    '"Good morning sir/ma, how are you today?"',
                    '"We will be leaving for [DESTINATION] shortly."',
                    '"Our preferred route is [ROUTE] and ETA is [TIME]."',
                    '"However, our travel details may be changed due to traffic feedback from the Hub. Thank you."',
                ],
            },
            {
                heading: 'Situation Report Script',
                highlight: 'Send SITREP to Command Centre every 3 minutes during transit',
                script: [
                    'DEPARTURE FROM NEST:',
                    '"Delta [Principal\'s Name] — First Course, ETA [TIME]"',
                    '',
                    'DEPARTURE FROM THEATRE:',
                    '"Delta [Principal\'s Name] — Dessert, ETA [TIME]"',
                    '',
                    'IN TRANSIT:',
                    '"Delta [Principal\'s Name] — Cocktail / Blue Cocktail / Red Cocktail"',
                    '',
                    'EMERGENCY:',
                    '"BROKEN ARROW — [Brief description of incident]"',
                ],
            },
            {
                heading: 'Road Incident Protocol',
                list: [
                    'If road incident occurs, Principal shall be evacuated WITH security DO and security detail',
                    'An armed officer shall remain with the affected Cheetah',
                    'Principal must NOT be exposed in transit except ALL vehicles are immobilized',
                    'DO shall escalate all road incidents to Command Centre using distress code: "BROKEN ARROW"',
                ],
            },
        ],
    },
    {
        id: 'airport-operations',
        title: 'Airport Operations (Alpha Oscar)',
        icon: Plane,
        color: 'text-sky-500', bg: 'bg-sky-500/10',
        badge: 'TCNP.01.06',
        subsections: [
            {
                heading: 'Operational Requirements',
                list: [
                    'There must be at least TWO AOs at Eagle Square to manage Papa/Mama experience',
                    'Charged, internet-enabled telephones for seamless communication with Command Centre, DOs, TOs, and NOs',
                    'Cover all airport logistic bases: pick-up Cheetah parking points, relationships with airport officials, updated flight plan',
                ],
            },
            {
                heading: 'Pre-Operation Checks',
                list: [
                    'Identify relevant personnel and authorities within Eagle Square — foster good relationships',
                    'Weekly visits to Eagle Square before events, upgraded to bi-weekly within one month to event',
                    'Prepare, obtain and review pre-arrival checklists for all Papas and Mamas in partnership with Command Centre, Captain, HOP and Secretariat',
                ],
            },
            {
                heading: 'During Operation — Arrival',
                list: [
                    'Ensure all AOs adhere to briefing script as approved by Captain and HOP',
                    'Dress-code, appearance and personal hygiene strictly as required',
                    'Devices, telephones, radios and communication apps to update all relevant teams as agreed with Command Centre',
                    'One AO must have emergency contact lists: visa, customs, immigration and partner DOs/TOs',
                    'Only pre-approved clearance and welcome processes may be used — emergency changes must be confirmed through Command Centre to HOP and Captain',
                    'Cheetah parking and pick-up points must be checked and approved daily BEFORE every operation',
                ],
            },
        ],
    },
    {
        id: 'nest-management',
        title: 'Nest Management (November Oscar)',
        icon: Hotel,
        color: 'text-pink-500', bg: 'bg-pink-500/10',
        badge: 'TCNP.01.07',
        subsections: [
            {
                heading: 'Protocol Check-in Procedures',
                table: {
                    cols: ['Procedure', 'Responsible', 'Timeline'],
                    rows: [
                        ['Confirm international guest visa status', 'HOD-AO', '2 weeks before arrival'],
                        ['Confirm immigration status and airport checkpoint requirements', 'HOD-AO', '24 hours before arrival'],
                        ['Confirm hotel reservation', 'HOD-CC', '24 hours before arrival'],
                        ['Perform all hotel room checks', 'NO', '6 hours before guest arrives'],
                        ['Complete comfort checklist', 'NO', '5 hours before guest arrives'],
                        ['Confirm guest arrival time to NO and provide updates', 'AO / NO', 'Continuous'],
                        ['Be on standby to receive guest at Nest', 'NO', 'Time of arrival at Nest'],
                        ['Collect ID and complete guest check-in', 'NO', 'Time of arrival at Nest'],
                        ['Deliver welcome pack, SIM card (if approved), room key and wifi password', 'DO / NO', 'Arrival at Cave'],
                    ],
                },
            },
            {
                heading: 'Comfort Checklist (Tick all before guest arrival)',
                list: [
                    '☐ What floor is the booked room located on?',
                    '☐ Are there any safety concerns with the room?',
                    '☐ Are there any health-related concerns with the room?',
                    '☐ Does the room and floor have a pleasant smell?',
                    '☐ Is the room well ventilated?',
                    '☐ Is the air-conditioning functioning?',
                    '☐ Are the conveniences clean and functional?',
                    '☐ Is the water pressure from shower and faucet correct?',
                    '☐ Is the water pressure in the lavatory appropriate?',
                    '☐ Does the hotel provide working internet services?',
                    '☐ Is the mini-bar stocked?',
                    '☐ Have you checked the closets for left overs?',
                    '☐ Is there a welcome note from the church available?',
                    '☐ Have accessories (flowers, welcome packs) been placed in the room?',
                    '☐ Is room service available for the guest?',
                    '☐ Can food be brought into the hotel?',
                    '☐ Does the room/hotel speak excellence (stains, smells, ambiance, reputation)?',
                ],
            },
        ],
    },
    {
        id: 'delta-oscar',
        title: 'Principal Management (Delta Oscar)',
        icon: Navigation,
        color: 'text-red-500', bg: 'bg-red-500/10',
        badge: 'TCNP.01.08',
        roleGate: ['delta_oscar'],
        subsections: [
            {
                heading: 'DO Responsibilities Overview',
                body: 'Delta Oscars are directly attached to principals throughout an operation. The DO must always ensure the principal is safe, briefed, comfortable, on schedule, and has everything they need. Maintain constant communication with Command Centre.',
            },
            {
                heading: 'Core DO Procedures',
                table: {
                    cols: ['Task', 'Procedure'],
                    rows: [
                        ['Receipt of Principal', 'Receive guest at Eagle Square, Nest, or Theatre as pre-determined. Welcome and introduce yourself using the approved briefing script.'],
                        ['Check-In at Nest', 'Accompany NO to the Cave. Ensure principal is settled. Provide your contact details. Confirm room satisfaction and brief on next trip itinerary including pick-up time, venue, and trip duration.'],
                        ['Hotel Pick-Up', 'Arrive at least 1 hour to pick-up time. Ride in the same Cheetah as the principal at all times. 2nd DO rides in advance Cheetah and communicates with Command Centre.'],
                        ['At the Den (Theatre)', 'Receive food menu and note principal\'s requests. Provide WiFi password. Ensure water, sweets and face towel packs are taken into the auditorium. MIC-up the principal before ministration.'],
                        ['Departure to Eagle Square', 'Communicate ETD to principal 24hrs before. Arrive 1hr ahead. NO manages checkout. Use farewell briefing script at Eagle Square.'],
                        ['During Operations', 'Monetary gifts from principal must be given to department finance team immediately. Fill feedback form within 1 week of operation completion.'],
                    ],
                },
            },
            {
                heading: 'Reception Briefing Script (Arrival)',
                highlight: 'Use when receiving the principal for the first time',
                script: [
                    '"Good morning/afternoon/evening [Title + Name]."',
                    '"Welcome to The Covenant Nation. My name is [Your Name] and I am your assigned Protocol Officer for this visit."',
                    '"We are here to ensure your stay is comfortable and seamless. Please do not hesitate to reach out to me for anything you need."',
                    '"I will be with you throughout your stay. Shall we proceed?"',
                ],
            },
            {
                heading: 'Situation Report (SITREP) — DO obligation every 3 mins',
                highlight: 'Send via Command Centre chat / radio during ALL transits',
                script: [
                    'First Course (Nest → Theatre):',
                    '"Delta [Papa Name] — First Course, ETA [TIME]"',
                    '',
                    'Cocktail (In transit, no issues):',
                    '"Delta [Papa Name] — Cocktail"',
                    '',
                    'Blue Cocktail (Mild traffic):',
                    '"Delta [Papa Name] — Blue Cocktail, [Road Name]"',
                    '',
                    'Red Cocktail (Heavy traffic):',
                    '"Delta [Papa Name] — Red Cocktail, [Road Name], ETA revised to [TIME]"',
                    '',
                    'Re-order (Route change):',
                    '"Delta [Papa Name] — Re-order, diverting via [Alternative Route]"',
                    '',
                    'Chapman (Arrived at Theatre gate):',
                    '"Delta [Papa Name] — Chapman, approaching now"',
                    '',
                    'Dessert (Theatre → Nest):',
                    '"Delta [Papa Name] — Dessert, ETA [TIME]"',
                    '',
                    'EMERGENCY:',
                    '"BROKEN ARROW — [Brief description of situation and location]"',
                ],
            },
            {
                heading: 'DO Post-Operation Feedback Form',
                body: 'Every DO is required to complete and submit a Post Operation Report within 1 week of operation completion. The report covers: Executive Summary, General Evaluation, What Went Well, What Didn\'t Go as Planned, What Required Improvement, Feedback on Team Members, Finance/Gifts received, and Key Recommendations.',
            },
            {
                heading: 'Key DO Rules',
                list: [
                    'A Protocol Officer must be stationed by the principal at ALL times',
                    'Monetary gifts received from the principal must be given to department finance team IMMEDIATELY',
                    'Principal must NOT be exposed in transit except all vehicles are immobilized',
                    'Maintain constant communication with Command Centre during all transits',
                    'DO must ride in the same Cheetah as the principal — not in a separate vehicle',
                    'All road incidents: escalate to Command Centre immediately using distress code "BROKEN ARROW"',
                ],
            },
        ],
    },
    {
        id: 'theatre-management',
        title: 'Theatre Management (Victor Oscar)',
        icon: Landmark,
        color: 'text-amber-500', bg: 'bg-amber-500/10',
        badge: 'TCNP.01.09',
        subsections: [
            {
                heading: 'Key Responsibilities',
                list: [
                    'Coordinate with Tango Uniform (Traffic) to provide unhindered access into and out of Theatre',
                    'Mobilize all Oscars not assigned to principals to welcome Papas at the Den',
                    'Liaise with HOP on bouquet presentations and ensure photographer is available',
                    'Ensure Prof or Duchess is available to welcome principal where necessary (in consultation with Captain)',
                    'Run the Routine Check (below) on the Den and Theatre facilities before and during each day\'s operation — at least 4 rounds',
                    'Liaise with cleaning services and School for cleaning and toiletries stock replenishment',
                    'Receive seating arrangement from Captain/HOP and liaise with ushers to reserve/block required seats',
                    'Reserved seats must remain vacant unless changed by Prof, Captain, VC, or HOP',
                    'Ensure seat reservation is made for ALL TCNP Oscars during operations',
                    'Liaise with theatre facility manager to ensure all requirements are met',
                    'Make contingency arrangements for special requirements at Mount Sinai, Den, or Theatre',
                    'Liaise with Tango Uniform for reservation of Cheetah park for principal and all TCNP Oscars',
                ],
            },
            {
                heading: 'Key Risks & Controls',
                table: {
                    cols: ['Key Risk', 'Key Control'],
                    rows: [
                        ['Principals might be obstructed from accessing or exiting the Theatre', 'Constant communication with Command Centre and Tango Uniform on entry and exit plans for every operation'],
                        ['Principal seats may be occupied by unwanted elements at arrival', 'Victor Oscar liaises with HOP and the ushers to reserve seats as appropriate'],
                        ['Mike Uniform, Tango Uniform and other external groups may not know TCNP requirements for invited principals', 'Victor Oscar team lead relates with the other groups, in consultation with Captain and HOP, per TCNP requirements'],
                        ['Unfit Theatre facilities may disrupt operations', `Victor Oscar ensures the checklist is followed at all times and rechecked at least ${MIN_ROUNDS} times during operations`],
                    ],
                },
            },
            {
                heading: 'Shared Responsibilities',
                table: {
                    cols: ['Responsible', 'Task', 'Procedure'],
                    rows: [
                        ['HOP / Captain', 'Bouquets', 'Notify Victor Oscar if there will be a bouquet presentation, and contact School / Prof / Duchess / person in charge'],
                        ['Captain / VC', 'Seating arrangement for principal', 'Where necessary, receive the seating arrangement from Prof and notify Victor Oscar for implementation'],
                        ['Captain / VO', 'Papas security', 'Confirm and implement the security protocol and arrangement made for the principal in the Theatre'],
                    ],
                },
            },
            {
                heading: 'Routine Check for Victor Oscar',
                highlight: `Before the operation, then at least ${MIN_ROUNDS} rounds in all`,
                body: 'Run on the Den and Theatre facilities before and during each day\'s operation. Log every round in Victor → Routine Check; when an item is not done, say what is outstanding in the notes.',
                list: VICTOR_ROUTINE_ITEMS.map(item => `☐ ${item.label}${item.source.startsWith('TCNP.01.09') ? '' : ` (${item.source})`}`),
                link: { href: '/victor?tab=routine-check', label: 'Open the Routine Check' },
            },
        ],
    },
    {
        id: 'echo-oscar',
        title: 'Equipment Management (Echo Oscar)',
        icon: Volume2,
        color: 'text-primary', bg: 'bg-primary/10',
        badge: 'TCNP.01.10',
        subsections: [
            {
                heading: 'Equipment Checklist',
                list: [
                    '☐ Check Mics are available with FULL battery power at Den',
                    '☐ Check DO to ensure right mic has been used on Papa',
                    '☐ Check with Mike Uniform to ensure mic signal is seen and ready',
                    '☐ Check backup handheld mic availability',
                    '☐ Check Umbrellas are available at Den',
                    '☐ Check Umbrellas are available in ALL Cheetahs',
                    '☐ Check Torches are available at Den, Cheetah and with DOs for night operations',
                    '☐ Check temporary communication devices for Papa are working at Den and Cheetah',
                    '☐ Check Internet/Data/WiFi is loaded, working and fully charged at Den and Cheetah at ALL times',
                ],
            },
            {
                heading: 'EO Procedures',
                list: [
                    'Liaise with Mike Uniform to ascertain availability of fully functional microphones',
                    'Receive confirmation of total number of microphones available and label them appropriately',
                    'Receive confirmation of designated mic for principal from Command Centre',
                    'Principals must always be evacuated to the Den for mic setup',
                    'Provide relevant equipment for operations: Torchlights, Umbrellas',
                    'Ensure all Cheetahs are fitted with portable torchlights for emergency lighting during night transit',
                    'Ensure Umbrellas are strategically placed around the Den',
                    'Ensure availability of fully functional radios for operations',
                    'Ensure functional WiFi device in Den and Cheetah with data, fully charged',
                    'Provide temporary communication devices (SIM cards, handsets) for principals to Delta Oscars',
                ],
            },
        ],
    },
    {
        id: 'command-centre',
        title: 'Command Centre Operations',
        icon: Terminal,
        color: 'text-emerald-500', bg: 'bg-emerald-500/10',
        badge: 'TCNP.01.11',
        subsections: [
            {
                heading: 'Objective',
                body: 'To ensure the timely, accurate and seamless transmission of information during operations. The Command Centre is the central hub for all information flow during any TCNP operation.',
            },
            {
                heading: 'Operations Plan — Command Centre Steps',
                list: [
                    '1. Receive notification of scheduled operation from Captain',
                    '2. Review operation to identify operational needs: personnel, Cheetah, Nests, etc.',
                    '3. Discuss requirements with Captain/EXCO for adoption and deployment',
                    '4. Notify identified assets on the operation schedule',
                    '5. Create secured communication platform (chat group) for the operation',
                    '6. Obtain contact details of key officers in all support units: Mike Uniform, Traffic Uniform, Ushering, Sound, W2M, etc.',
                    '7. Relay relevant information to designated officers via the secured chat platform',
                    '8. Coordinate daily debrief to identify learning points',
                ],
            },
            {
                heading: 'After Operations',
                list: [
                    'Engage Oscar team leads/Delta Oscars for debrief/report on activities',
                    'Collate report into a consolidated report for the designated operation',
                    'Forward consolidated report to Captain for review',
                    'Receive feedback from Captain on operation report',
                    'Forward learning points to Oscar team leads for implementation',
                    'Archive report for future reference',
                ],
            },
            {
                heading: 'Critical Success Factors',
                list: [
                    'Good understanding of all operations',
                    'Timely communication of plans from School',
                    'Availability of encrypted communication applications',
                    'Good rapport with relevant stakeholders',
                    'Open communication channel with Prof, School and all Oscars',
                ],
            },
        ],
    },
    {
        id: 'welfare',
        title: 'Welfare',
        icon: Star,
        color: 'text-rose-500', bg: 'bg-rose-500/10',
        badge: 'TCNP.01.12',
        subsections: [
            {
                heading: 'Officer Database',
                list: [
                    'Maintain digital records for all officers: Names, Address, Birthdays, Phone Numbers, Email',
                    'Store data in digital storage files',
                ],
            },
            {
                heading: 'Weekly Prayers',
                list: [
                    'Draw up weekly prayer schedule for officers',
                    'Every Monday: notify all members of the prayer focus for the week',
                    'Every Saturday: moderate the prayer watch for the week',
                    'Note: Prayer watches are organized at the instance of the Captain and before operations',
                ],
            },
            {
                heading: 'Team Visits',
                list: [
                    'Receive notification of child delivery and other life events',
                    'Notify all team members via closed communication platform',
                    'Schedule visit and notify all members',
                    'Forward unit gift/token to the affected officer',
                ],
            },
        ],
    },
    {
        id: 'tcn-vision',
        title: 'TCN Vision & Faith',
        icon: BookOpen,
        color: 'text-cyan-500', bg: 'bg-cyan-500/10',
        badge: 'TCNP.01.14',
        subsections: [
            {
                heading: 'The Covenant Nation Vision',
                highlight: 'Every Protocol Officer must know and be able to enunciate this vision precisely',
                body: '"To teach Christians who they are in Christ Jesus, and how to live a victorious life."',
            },
        ],
    },
]

// ─── Component ────────────────────────────────────────────────────────────────
type UnitDoc = { id: string, oscar: string, title: string, content: string, doc_type: string }

// Training targets a unit document at a unit role key (training/page.tsx
// TARGET_OSCARS). The one access rule says unit belonging comes from active
// memberships, so a target matches the officer's membership slugs, not their
// role or Oscar text. A target stored as a slug matches that slug directly.
const DOC_TARGET_UNIT_SLUGS: Record<string, string[]> = {
    alpha_oscar: ['alpha'],
    command: ['command'],
    compliance_oscar: ['compliance'],
    echo_oscar: ['echo'],
    november_oscar: ['november_den', 'november_nest'],
    noscar_den: ['november_den'],
    noscar_nest: ['november_nest'],
    serial_oscar: ['serial'],
    sierra_oscar: ['serial'],
    tango_oscar: ['tango'],
    training_oscar: ['training'],
    victor_oscar: ['victor'],
    welfare_oscar: ['welfare'],
}

function docMatchesOfficer(target: string | null | undefined, unitSlugs: readonly string[], role: string | null): boolean {
    const key = (target ?? '').trim().toLowerCase()
    if (!key) return false
    if (key === 'all') return true
    // Delta Oscar is a duty (the role), not a unit.
    if (key === 'delta_oscar') return role === 'delta_oscar'
    const unitKey = key.replace(/^head_/, '')
    return (DOC_TARGET_UNIT_SLUGS[unitKey] ?? [unitKey]).some(slug => unitSlugs.includes(slug))
}

const subsectionKey = (sectionId: string, index: number) => `${sectionId}-${index}`

function SOPContent() {
    const supabase = createClient()
    const params = useSearchParams()
    const [search, setSearch] = useState('')
    const [adminGranted, setAdminGranted] = useState(false)
    const [userRole, setUserRole] = useState<string | null>(null)
    const { memberships } = useMyUnitMemberships()
    const [customDocs, setCustomDocs] = useState<UnitDoc[]>([])
    const [docsStatus, setDocsStatus] = useState<'loading' | 'error' | 'ready'>('loading')
    // Bumped by "Try again" to run the loader once more.
    const [reloadToken, setReloadToken] = useState(0)
    const contentRef = useRef<HTMLDivElement>(null)

    // The open section lives in ?section=, so a refresh or a shared link lands on it.
    const requestedSection = params.get('section')
    const active = requestedSection || 'call-signs'

    const [expandedSections, setExpandedSections] = useState<Set<string>>(() => {
        // Start with every subsection of the opening section expanded
        const opening = SOP_SECTIONS.find(s => s.id === active) ?? SOP_SECTIONS[0]
        return new Set(opening.subsections.map((_, i) => subsectionKey(opening.id, i)))
    })

    useEffect(() => {
        let cancelled = false
        const load = async () => {
            try {
                const { data: { user }, error: authError } = await supabase.auth.getUser()
                // A dropped connection is not "signed out": the unit documents
                // would be missing without a word.
                if (!user && authError && authError.name !== 'AuthSessionMissingError') throw authError
                if (!user) { if (!cancelled) setDocsStatus('ready'); return }
                const { data, error: userError } = await supabase.from('users').select('role, has_admin_access').eq('id', user.id).single()
                if (userError) throw userError
                if (cancelled) return
                if (data) { setUserRole(data.role); setAdminGranted(data.has_admin_access) }

                const { data: docs, error: docsError } = await supabase.from('oscar_documents').select('*')
                if (docsError) throw docsError
                if (cancelled) return
                setCustomDocs((docs ?? []) as UnitDoc[])
                // A link straight to a unit document arrives before the documents do.
                setExpandedSections(prev => new Set([...prev, ...(docs ?? []).flatMap((_, i) => [subsectionKey('unit-sops', i), subsectionKey('unit-codes', i)])]))
                setDocsStatus('ready')
            } catch (err) {
                console.error('Unit SOP documents failed to load:', err)
                if (!cancelled) setDocsStatus('error')
            }
        }
        void load()
        return () => { cancelled = true }
    }, [supabase, reloadToken])

    const retryDocs = () => {
        setDocsStatus('loading')
        setReloadToken(token => token + 1)
    }

    const dynamicSections = useMemo(() => {
        if (!userRole) return SOP_SECTIONS
        const unitSlugs = memberUnitSlugs(memberships)
        const matches = customDocs.filter(d => docMatchesOfficer(d.oscar, unitSlugs, userRole))

        const sops = matches.filter(d => d.doc_type === 'sop')
        const codes = matches.filter(d => d.doc_type === 'code_of_conduct')

        const custom: SOPSection[] = []
        if (sops.length > 0) {
            custom.push({
                id: 'unit-sops',
                title: 'Unit specific SOPs',
                icon: BookOpen,
                color: 'text-blue-500', bg: 'bg-blue-500/10',
                badge: 'UNIT.SOP',
                subsections: sops.map(s => ({
                    heading: s.title,
                    body: s.content
                }))
            })
        }
        if (codes.length > 0) {
            custom.push({
                id: 'unit-codes',
                title: 'Code of Conduct',
                icon: Shield,
                color: 'text-rose-500', bg: 'bg-rose-500/10',
                badge: 'UNIT.CODE',
                subsections: codes.map(c => ({
                    heading: c.title,
                    body: c.content
                }))
            })
        }
        return [...SOP_SECTIONS, ...custom]
    }, [customDocs, userRole, memberships])

    // Always show DO section to DOs, admins, captains
    const isDO = userRole === 'delta_oscar'
    const isAdmin = hasAdminAccess(userRole, adminGranted)

    const query = search.trim().toLowerCase()

    const filtered = useMemo(() =>
        dynamicSections.filter(s => {
            if (query === '') return true
            return s.title.toLowerCase().includes(query) ||
                s.badge.toLowerCase().includes(query) ||
                s.subsections.some(sub => subsectionMatches(sub, query))
        }),
        [query, dynamicSections]
    )

    // Each result keeps its own section id and its position in that section,
    // so opening one never opens a card from another section.
    const resultsFor = (q: string) => dynamicSections.flatMap(s =>
        s.subsections
            .map((sub, index) => ({ sub, key: subsectionKey(s.id, index), section: s }))
            .filter(({ sub }) => subsectionMatches(sub, q))
    )
    const results = query ? resultsFor(query) : []

    const activeSection = dynamicSections.find(s => s.id === active) ?? dynamicSections[0]
    // A unit document's section only exists once the documents have loaded.
    const waitingForSection = Boolean(requestedSection) && !dynamicSections.some(s => s.id === requestedSection) && docsStatus === 'loading'

    const toggleSection = (id: string) => {
        setExpandedSections(prev => {
            const next = new Set(prev)
            if (next.has(id)) next.delete(id)
            else next.add(id)
            return next
        })
    }

    const changeSearch = (value: string) => {
        setSearch(value)
        const q = value.trim().toLowerCase()
        // Matches open as they are found, so a result is readable at once.
        if (q) setExpandedSections(prev => new Set([...prev, ...resultsFor(q).map(r => r.key)]))
    }

    // When navigating between SOP sections, auto-expand all subsections
    const navigateTo = (id: string) => {
        setSearch('')
        const url = new URL(window.location.href)
        if (id === 'call-signs') url.searchParams.delete('section')
        else url.searchParams.set('section', id)
        window.history.replaceState(null, '', url)
        const section = dynamicSections.find(s => s.id === id)
        if (section) {
            setExpandedSections(new Set(section.subsections.map((_, i) => subsectionKey(id, i))))
        }
        // On a phone the section list sits below the content: bring the
        // newly opened section into view.
        const content = contentRef.current
        if (content && content.getBoundingClientRect().top < 0) content.scrollIntoView({ block: 'start' })
    }

    const renderSubsection = (sub: SubSection) => (
        <div className="pb-4 last:pb-0">
            {sub.highlight && (
                <div className="text-[11px] uppercase font-bold tracking-widest text-primary/70 mb-2 pl-1">{sub.highlight}</div>
            )}
            {sub.body && (
                <p className="whitespace-pre-line break-words text-sm text-muted-foreground leading-relaxed mb-2">{sub.body}</p>
            )}
            {sub.script && (
                <div className="rounded-xl bg-muted/60 border border-border/50 p-4 font-mono text-xs text-foreground/90 space-y-1">
                    {sub.script.map((line, j) =>
                        line === '' ? <div key={j} className="h-2" /> :
                            line.endsWith(':') ? <div key={j} className="text-primary font-bold mt-1">{line}</div> :
                                <div key={j} className="pl-3 border-l-2 border-primary/30 leading-relaxed">{line}</div>
                    )}
                </div>
            )}
            {sub.list && (
                <ul className="space-y-1.5">
                    {sub.list.map((item, j) => (
                        <li key={j} className={cn(
                            "text-sm text-muted-foreground leading-snug flex gap-2",
                            item.startsWith('☐') ? 'font-mono text-[12px]' : ''
                        )}>
                            {!item.startsWith('☐') && <span className="mt-1.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-primary/50" />}
                            <span>{item}</span>
                        </li>
                    ))}
                </ul>
            )}
            {sub.link && (
                <Link
                    href={sub.link.href}
                    className="mt-2 inline-flex min-h-11 items-center rounded-md border border-primary/30 bg-primary/5 px-3 text-sm font-medium text-primary hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
                >
                    {sub.link.label}
                </Link>
            )}
            {sub.table && (
                <div className="overflow-x-auto rounded-xl border border-border/50">
                    <table className="min-w-full text-xs">
                        <thead>
                            <tr className="bg-muted/50 border-b border-border/50">
                                {sub.table.cols.map((col, j) => (
                                    <th key={j} className="px-4 py-2.5 text-left font-semibold text-foreground">{col}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {sub.table.rows.map((row, j) => (
                                <tr key={j} className={cn("border-b border-border/30 last:border-0", j % 2 === 0 ? 'bg-background/40' : 'bg-muted/20')}>
                                    {row.map((cell, k) => (
                                        <td key={k} className={cn("px-4 py-2.5 text-muted-foreground align-top", k === 0 ? 'font-semibold text-foreground whitespace-nowrap' : '')}>{cell}</td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    )

    const doQuickReference = (isDO || isAdmin) && (
        <button
            type="button"
            onClick={() => navigateTo('delta-oscar')}
            aria-current={!query && active === 'delta-oscar' ? 'page' : undefined}
            className={cn(
                "flex min-h-11 w-full items-center gap-2 rounded-xl p-3 text-left text-xs border transition-all",
                !query && active === 'delta-oscar'
                    ? 'bg-red-500/20 border-red-500/40 text-red-600 dark:text-red-400'
                    : 'bg-red-500/5 border-red-500/20 text-red-600/70 hover:bg-red-500/10 dark:text-red-400/80'
            )}
        >
            <Navigation className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
            <div>
                <div className="font-bold">DO Quick Reference</div>
                <div className="text-xs opacity-70">Scripts, SITREPs & Checklists</div>
            </div>
        </button>
    )

    const docsNotice = docsStatus === 'loading' ? (
        <div className="space-y-1.5" aria-label="Loading unit documents">
            <Skeleton className="h-9 rounded-lg" />
            <Skeleton className="h-9 rounded-lg" />
        </div>
    ) : docsStatus === 'error' ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs">
            <span className="min-w-0 text-muted-foreground">Unit SOPs and codes of conduct could not load.</span>
            <Button variant="outline" size="sm" className="h-9" onClick={retryDocs}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
            </Button>
        </div>
    ) : null

    const ActiveIcon = activeSection.icon
    const shownCards = query
        ? results
        : activeSection.subsections.map((sub, index) => ({ sub, key: subsectionKey(activeSection.id, index), section: activeSection }))

    return (
        <div className="space-y-5 page-enter">
            <PageHeader
                icon={ScrollText}
                title="SOP Manual"
                description="TCNP standard operating procedures, call signs and checklists."
                actions={
                    <div className="relative w-full sm:w-64">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                        <Input
                            type="search"
                            aria-label="Search the SOP manual"
                            placeholder="Search SOP..."
                            value={search}
                            onChange={e => changeSearch(e.target.value)}
                            className="h-10 pl-9 text-base sm:text-sm"
                        />
                    </div>
                }
            />

            <div className="flex flex-col gap-6 md:flex-row md:items-start">
                {/* Left sidebar nav (tablet and up) */}
                <aside className="hidden w-64 flex-shrink-0 flex-col gap-3 md:sticky md:top-0 md:flex md:max-h-[calc(100dvh-4rem-3rem)] md:overflow-y-auto">
                    {doQuickReference}

                    {/* Nav */}
                    <nav aria-label="SOP sections" className="space-y-0.5">
                        {filtered.map(section => {
                            const Icon = section.icon
                            const isActive = !query && activeSection.id === section.id
                            return (
                                <button
                                    key={section.id}
                                    type="button"
                                    onClick={() => navigateTo(section.id)}
                                    aria-current={isActive ? 'page' : undefined}
                                    className={cn(
                                        "w-full flex min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors",
                                        isActive ? 'bg-primary/10 text-primary font-semibold' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                    )}
                                >
                                    <div className={cn('rounded-md p-1.5 flex-shrink-0', section.bg)}>
                                        <Icon className={cn('h-3 w-3', section.color)} aria-hidden="true" />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="truncate">{section.title}</div>
                                        <div className="text-[11px] opacity-60 font-mono">{section.badge}</div>
                                    </div>
                                    {isActive && <ChevronRight className="h-3 w-3 flex-shrink-0" aria-hidden="true" />}
                                </button>
                            )
                        })}
                    </nav>

                    {docsNotice}

                    {/* Version footer */}
                    <div className="rounded-xl border bg-muted/30 p-3 text-xs text-muted-foreground">
                        <div className="flex items-center gap-1.5 mb-1"><FileText className="h-3 w-3" aria-hidden="true" /><span className="font-medium">TCNP SOP Manual</span></div>
                        <p>Version 1.0 · 2021 Update</p>
                        <p className="mt-1 opacity-60">Strictly Confidential — Protocol Members Only</p>
                    </div>
                </aside>

                {/* Content area */}
                <div ref={contentRef} className="min-w-0 flex-1 scroll-mt-4">
                    {/* Phones: change section from the top. The full list sits
                        under the section, a long scroll away in this manual. */}
                    <nav aria-label="SOP sections" className="-mx-3 mb-4 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden">
                        {dynamicSections.map(s => {
                            const isActive = !query && activeSection.id === s.id
                            return (
                                <button key={s.id} type="button" onClick={() => navigateTo(s.id)}
                                    aria-current={isActive ? 'page' : undefined}
                                    className={cn(
                                        'min-h-11 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors active:bg-muted',
                                        isActive ? 'border-primary/40 bg-primary/10 text-primary' : 'text-muted-foreground'
                                    )}>
                                    {s.title}
                                </button>
                            )
                        })}
                    </nav>
                    {doQuickReference && <div className="mb-4 md:hidden">{doQuickReference}</div>}
                    {/* A missing unit document must be noticed, so it is said at the top. */}
                    {docsStatus === 'error' && <div className="mb-4 md:hidden">{docsNotice}</div>}

                    {waitingForSection ? (
                        <div className="max-w-3xl space-y-4" aria-label="Loading section">
                            <Skeleton className="h-12 w-2/3 rounded-xl" />
                            <Skeleton className="h-24 rounded-xl" />
                            <Skeleton className="h-24 rounded-xl" />
                        </div>
                    ) : query && results.length === 0 ? (
                        <EmptyState
                            icon={Search}
                            title={<>No results for &ldquo;{search.trim()}&rdquo;</>}
                            description="Try a different word, or browse the sections."
                            action={<Button variant="outline" size="sm" className="h-9" onClick={() => setSearch('')}>Clear search</Button>}
                        />
                    ) : (
                        <div className="max-w-3xl space-y-4">
                            {/* Section heading */}
                            <div className="flex items-start gap-4 mb-6">
                                {query ? (
                                    <div className="rounded-2xl bg-muted p-3 flex-shrink-0">
                                        <Search className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
                                    </div>
                                ) : (
                                    <div className={cn('rounded-2xl p-3 flex-shrink-0', activeSection.bg)}>
                                        <ActiveIcon className={cn('h-6 w-6', activeSection.color)} aria-hidden="true" />
                                    </div>
                                )}
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2 mb-0.5">
                                        <h2 className="text-xl font-bold">{query ? 'Search results' : activeSection.title}</h2>
                                        <Badge variant="secondary" className="text-[11px] font-mono tracking-widest">
                                            {query ? `${results.length} ${results.length === 1 ? 'MATCH' : 'MATCHES'}` : activeSection.badge}
                                        </Badge>
                                    </div>
                                    {!query && activeSection.roleGate && (
                                        <div className="flex items-center gap-1 text-xs text-muted-foreground font-semibold">
                                            <Lock className="h-2.5 w-2.5" aria-hidden="true" /> Delta Oscar reference material
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Subsections */}
                            {shownCards.map(({ sub, key, section }) => {
                                const open = expandedSections.has(key)
                                return (
                                    <Card key={key} className="border-border/50 shadow-sm overflow-hidden">
                                        <button
                                            type="button"
                                            className="min-h-11 w-full rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                            aria-expanded={open}
                                            onClick={() => toggleSection(key)}
                                        >
                                            <CardHeader className="pb-3 pt-4 px-5">
                                                <div className="flex items-center justify-between gap-3">
                                                    <div className="min-w-0">
                                                        {query && <p className="text-[11px] font-medium text-muted-foreground">{section.title}</p>}
                                                        <CardTitle className="text-sm font-semibold">{sub.heading}</CardTitle>
                                                    </div>
                                                    <ChevronDown
                                                        aria-hidden="true"
                                                        className={cn('h-4 w-4 text-muted-foreground flex-shrink-0 transition-transform', open ? 'rotate-180' : '')}
                                                    />
                                                </div>
                                            </CardHeader>
                                        </button>
                                        {open && (
                                            <CardContent className="px-5 pb-5 pt-0">
                                                <div className="h-px bg-border/50 mb-4 -mx-5 px-5" />
                                                {renderSubsection(sub)}
                                            </CardContent>
                                        )}
                                    </Card>
                                )
                            })}
                        </div>
                    )}

                    {/* Phones: every section, including unit documents */}
                    <nav aria-label="All SOP sections" className="mt-6 border-t pt-6 md:hidden">
                        <p className="text-xs text-muted-foreground font-medium mb-3">All SOP Sections</p>
                        <div className="grid grid-cols-2 gap-2">
                            {dynamicSections.map(s => {
                                const I = s.icon
                                const isActive = !query && activeSection.id === s.id
                                return (
                                    <button key={s.id} type="button" onClick={() => navigateTo(s.id)}
                                        aria-current={isActive ? 'page' : undefined}
                                        className={cn(
                                            "flex min-h-11 min-w-0 items-center gap-2 rounded-xl border p-3 text-left text-xs transition-colors",
                                            isActive ? 'border-primary/40 bg-primary/10 text-primary' : 'hover:bg-muted'
                                        )}>
                                        <div className={cn('shrink-0 rounded-md p-1', s.bg)}><I className={cn('h-3 w-3', s.color)} aria-hidden="true" /></div>
                                        <span className="truncate font-medium">{s.title}</span>
                                    </button>
                                )
                            })}
                        </div>
                        {docsStatus === 'loading' && <div className="mt-3">{docsNotice}</div>}
                    </nav>
                </div>
            </div>
        </div>
    )
}

export default function SOPPage() {
    return (
        <Suspense fallback={<Skeleton className="h-96 rounded-2xl" aria-label="Loading the SOP manual" />}>
            <SOPContent />
        </Suspense>
    )
}
