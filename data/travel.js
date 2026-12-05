// Travel planning data for the Trip planner tab and race cards.
// Public holidays: Ministry of Manpower, "Public holidays for 2027" (press release, 2026).
// Flight times and costs are typical ESTIMATES from Singapore (Changi), in SGD, for planning only:
// edit them here, or override any race's costs in the Trip planner tab.
//   h      = typical flight time in hours, door-to-door flying (1-stop routes include the connection)
//   fare   = typical return economy fare, booked a few months ahead
//   hotel  = mid-range hotel per night
//   daily  = food, local transport and extras per day

window.SG_HOLIDAYS = [
  { date: "2026-12-25", name: "Christmas Day" },
  { date: "2027-01-01", name: "New Year's Day" },
  { date: "2027-02-06", name: "Chinese New Year" },
  { date: "2027-02-07", name: "Chinese New Year" },
  { date: "2027-02-08", name: "Chinese New Year (in lieu)" },
  { date: "2027-03-10", name: "Hari Raya Puasa" },
  { date: "2027-03-26", name: "Good Friday" },
  { date: "2027-05-01", name: "Labour Day (Saturday)" },
  { date: "2027-05-17", name: "Hari Raya Haji" },
  { date: "2027-05-20", name: "Vesak Day" },
  { date: "2027-08-09", name: "National Day" },
  { date: "2027-10-28", name: "Deepavali" },
  { date: "2027-12-25", name: "Christmas Day (Saturday)" },
];

// Country defaults, then city overrides (matched against the race's city text).
window.TRAVEL_COUNTRY = {
  "Singapore":      { h: 0,    fare: 0,    hotel: 0,   daily: 0 },
  "Malaysia":       { h: 1,    fare: 150,  hotel: 110, daily: 60 },
  "Thailand":       { h: 2.4,  fare: 300,  hotel: 120, daily: 70 },
  "Indonesia":      { h: 2,    fare: 280,  hotel: 110, daily: 60 },
  "Vietnam":        { h: 2.2,  fare: 280,  hotel: 100, daily: 60 },
  "Philippines":    { h: 3.6,  fare: 320,  hotel: 120, daily: 60 },
  "Cambodia":       { h: 2,    fare: 350,  hotel: 90,  daily: 50 },
  "Laos":           { h: 3.5,  fare: 450,  hotel: 80,  daily: 50 },
  "Myanmar":        { h: 2.5,  fare: 350,  hotel: 90,  daily: 50 },
  "Brunei":         { h: 2.2,  fare: 300,  hotel: 120, daily: 60 },
  "Australia":      { h: 8,    fare: 900,  hotel: 230, daily: 120 },
  "New Zealand":    { h: 10.5, fare: 1200, hotel: 230, daily: 120 },
  "Japan":          { h: 7,    fare: 900,  hotel: 180, daily: 110 },
  "South Korea":    { h: 6.3,  fare: 750,  hotel: 160, daily: 100 },
  "China":          { h: 5.5,  fare: 650,  hotel: 140, daily: 80 },
  "Taiwan":         { h: 4.7,  fare: 500,  hotel: 150, daily: 80 },
  "Hong Kong":      { h: 3.8,  fare: 450,  hotel: 230, daily: 100 },
  "Macau":          { h: 3.7,  fare: 450,  hotel: 200, daily: 100 },
  "_Europe":        { h: 15,   fare: 1500, hotel: 220, daily: 130 },
  "United States":  { h: 20,   fare: 1800, hotel: 300, daily: 150 },
  "USA":            { h: 20,   fare: 1800, hotel: 300, daily: 150 },
  "_default":       { h: 12,   fare: 1500, hotel: 200, daily: 120 },
};

window.TRAVEL_CITY = {
  // Malaysia
  "Johor": { h: 0.5, fare: 30, hotel: 100, mode: "drive" }, "Desaru": { h: 1.5, fare: 40, hotel: 180, mode: "drive" },
  "Penang": { h: 1.5, fare: 180 }, "George Town": { h: 1.5, fare: 180 }, "Kuching": { h: 1.7, fare: 220 },
  "Kota Kinabalu": { h: 2.5, fare: 280 }, "Langkawi": { h: 1.5, fare: 220 }, "Ipoh": { h: 1.3, fare: 200 },
  "Melaka": { h: 3, fare: 50, mode: "coach" }, "Malacca": { h: 3, fare: 50, mode: "coach" },
  // Southeast Asia
  "Bangkok": { h: 2.4, fare: 280 }, "Phuket": { h: 1.8, fare: 260 }, "Chiang Mai": { h: 3, fare: 380 }, "Pattaya": { h: 3.5, fare: 300 },
  "Bali": { h: 2.5, fare: 320 }, "Jakarta": { h: 1.8, fare: 250 }, "Magelang": { h: 2.5, fare: 380 }, "Borobudur": { h: 2.5, fare: 380 },
  "Batam": { h: 1, fare: 60, mode: "ferry" }, "Bintan": { h: 1, fare: 80, mode: "ferry" },
  "Ho Chi Minh": { h: 2, fare: 250 }, "Hanoi": { h: 3.3, fare: 330 }, "Da Nang": { h: 2.8, fare: 350 }, "Ha Long": { h: 5, fare: 350 },
  "Manila": { h: 3.6, fare: 300 }, "Cebu": { h: 3.8, fare: 360 }, "Siem Reap": { h: 2, fare: 380 }, "Phnom Penh": { h: 2, fare: 300 },
  // Australia & NZ
  "Sydney": { h: 8, fare: 900 }, "Melbourne": { h: 7.5, fare: 850 }, "Gold Coast": { h: 8, fare: 850 }, "Brisbane": { h: 7.5, fare: 800 },
  "Perth": { h: 5, fare: 600, hotel: 200 }, "Adelaide": { h: 6.5, fare: 850 }, "Canberra": { h: 9.5, fare: 1050 }, "Darwin": { h: 4.5, fare: 650 },
  "Hobart": { h: 10.5, fare: 1100 }, "Cairns": { h: 6, fare: 900 }, "Auckland": { h: 10.5, fare: 1200 }, "Queenstown": { h: 13, fare: 1400 },
  // Japan
  "Tokyo": { h: 7, fare: 900, hotel: 200 }, "Osaka": { h: 6.5, fare: 850 }, "Kyoto": { h: 7.5, fare: 850 }, "Kobe": { h: 7.5, fare: 850 },
  "Nagoya": { h: 6.5, fare: 900 }, "Fukuoka": { h: 6, fare: 800 }, "Sapporo": { h: 8, fare: 1000 }, "Hokkaido": { h: 8, fare: 1000 },
  "Naha": { h: 6, fare: 850 }, "Okinawa": { h: 6, fare: 850 }, "Yokohama": { h: 7.5, fare: 900 }, "Saitama": { h: 7.5, fare: 900 },
  "Kumamoto": { h: 8.5, fare: 950 }, "Kagoshima": { h: 9, fare: 950 }, "Kitakyushu": { h: 7.5, fare: 900 }, "Hofu": { h: 8.5, fare: 950 },
  "Oita": { h: 8.5, fare: 950 }, "Beppu": { h: 8.5, fare: 950 }, "Marugame": { h: 8.5, fare: 950 },
  // Korea
  "Seoul": { h: 6.3, fare: 750 }, "Busan": { h: 6, fare: 750 }, "Gyeongju": { h: 7.5, fare: 800 }, "Chuncheon": { h: 8, fare: 780 }, "Jeju": { h: 8, fare: 850 },
  // Greater China
  "Shanghai": { h: 5.5, fare: 650 }, "Beijing": { h: 6.5, fare: 700 }, "Guangzhou": { h: 4, fare: 500 }, "Shenzhen": { h: 4, fare: 500 },
  "Xiamen": { h: 4, fare: 550 }, "Chengdu": { h: 4.8, fare: 650 }, "Chongqing": { h: 4.8, fare: 650 }, "Hangzhou": { h: 5, fare: 650 },
  "Wuxi": { h: 7, fare: 700 }, "Xi'an": { h: 5.5, fare: 700 }, "Lanzhou": { h: 9, fare: 850 }, "Kunming": { h: 4, fare: 550 },
  "Taipei": { h: 4.7, fare: 500 }, "Kaohsiung": { h: 4.3, fare: 500 },
  // Europe
  "London": { h: 14, fare: 1500, hotel: 280, daily: 150 }, "Paris": { h: 13.5, fare: 1400, hotel: 250 }, "Berlin": { h: 15.5, fare: 1350 },
  "Frankfurt": { h: 12.5, fare: 1300 }, "Munich": { h: 12.5, fare: 1350 }, "Amsterdam": { h: 13, fare: 1350, hotel: 250 },
  "Rome": { h: 13, fare: 1400 }, "Milan": { h: 12.5, fare: 1350 }, "Barcelona": { h: 15.5, fare: 1400 }, "Madrid": { h: 15.5, fare: 1400 },
  "Valencia": { h: 16.5, fare: 1450 }, "Seville": { h: 17, fare: 1500 }, "Lisbon": { h: 17, fare: 1450 }, "Zurich": { h: 13, fare: 1450, hotel: 280 },
  "Copenhagen": { h: 13, fare: 1400, hotel: 260 }, "Stockholm": { h: 15, fare: 1400 }, "Helsinki": { h: 12.5, fare: 1350 },
  "Athens": { h: 11, fare: 1200, hotel: 170 }, "Istanbul": { h: 11, fare: 1100, hotel: 150 }, "Vienna": { h: 15, fare: 1400 },
  "Prague": { h: 15, fare: 1350, hotel: 160 }, "Budapest": { h: 15, fare: 1350, hotel: 150 }, "Dublin": { h: 16, fare: 1500, hotel: 260 },
  "Edinburgh": { h: 16, fare: 1500 }, "Newcastle": { h: 16, fare: 1500 }, "Manchester": { h: 14, fare: 1450 }, "Brighton": { h: 15, fare: 1500 },
  "Rotterdam": { h: 14, fare: 1350 }, "Hamburg": { h: 15, fare: 1350 }, "Florence": { h: 15, fare: 1400 }, "Venice": { h: 15, fare: 1400 },
  "Warsaw": { h: 15, fare: 1300, hotel: 140 }, "Oslo": { h: 15, fare: 1450, hotel: 260 }, "Reykjavik": { h: 18, fare: 1800, hotel: 280 },
  // North America & Majors
  "New York": { h: 18.5, fare: 1800, hotel: 380 }, "Boston": { h: 20, fare: 1900, hotel: 350 }, "Chicago": { h: 20, fare: 1800, hotel: 300 },
  "Cape Town": { h: 14, fare: 1400, hotel: 150 }, "Dubai": { h: 7.5, fare: 700, hotel: 200 },
};

// Typical entry fees (SGD) by race type, used until you enter the real one.
window.ENTRY_FEE = { "5K": 45, "10K": 65, "21.1K": 95, "42.2K": 130, "Ultra": 160, majorFull: 300, abroadFactor: 1.3 };
