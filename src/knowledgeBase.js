// Knowledge base for a FICTIONAL car service center used in this capstone demo.
// Everything the agent is allowed to say about the business comes from this file.
// Edit this file to change the business; the prompt and the mock engine both read it.

const KB = {
  businessName: 'AutoPro Service Center',
  agentName: 'Sara',
  disclaimer: 'Fictional business created for an academic project.',
  city: 'Jeddah, Saudi Arabia',
  address: 'Building 12, Prince Sultan Road, Al Rawdah District, Jeddah',
  hours: {
    summary: 'Saturday to Thursday, 8 AM to 8 PM. Closed on Friday.',
    open: '08:00',
    close: '20:00',
    closedDays: ['Friday'],
    lastBooking: '7 PM (last appointment slot of the day)',
  },
  greeting:
    'Hello, thank you for calling AutoPro Service Center. I am Sara, your virtual assistant. How can I help you today?',
  currency: 'SAR',
  pricesNote: 'Prices include 15% VAT. Final price is confirmed after the technician inspects the car.',
  services: [
    { name: 'Oil and filter change', price: 'from SAR 150 (fully synthetic from SAR 250)', duration: 'about 45 minutes', keywords: ['oil', 'filter', 'oil change'] },
    { name: 'Periodic maintenance service (5,000 / 10,000 / 20,000 km)', price: 'from SAR 350', duration: 'about 2 hours', keywords: ['maintenance', 'periodic', '10000', '5000', '20000', '10,000', '5,000', '20,000', 'km service', 'full service', 'general service'] },
    { name: 'AC check and gas refill', price: 'SAR 199', duration: 'about 1 hour', keywords: ['ac', 'a/c', 'air conditioning', 'aircon', 'cooling', 'gas refill'] },
    { name: 'Brake inspection and brake pad replacement', price: 'inspection free; pad replacement from SAR 300 per axle', duration: 'about 1 hour', keywords: ['brake', 'brakes', 'pads'] },
    { name: 'Battery test and replacement', price: 'test free; replacement from SAR 350 including installation', duration: 'about 30 minutes', keywords: ['battery'] },
    { name: 'Tyre rotation, balancing and wheel alignment', price: 'rotation and balancing SAR 120; alignment SAR 150', duration: 'about 1 hour', keywords: ['tyre', 'tire', 'tyres', 'tires', 'alignment', 'balancing', 'rotation', 'wheel'] },
    { name: 'Computer diagnostics (check engine light)', price: 'SAR 150, waived if the repair is done with us', duration: 'about 45 minutes', keywords: ['diagnostic', 'diagnostics', 'check engine', 'engine light', 'warning light', 'scan'] },
    { name: 'Car wash and interior cleaning', price: 'SAR 80', duration: 'about 1 hour', keywords: ['wash', 'cleaning', 'clean', 'interior'] },
  ],
  notOffered: [
    'body work, painting or accident repair',
    'windshield replacement',
    'window tinting',
    'car sales or trade-ins',
    'insurance claim processing',
    'towing or roadside assistance',
  ],
  brands:
    'We service most Japanese, Korean and American brands, such as Toyota, Lexus, Hyundai, Kia, Nissan, Honda, Mitsubishi, Ford, Chevrolet and GMC. For European brands, a service advisor must confirm first.',
  booking:
    'Customers can request an appointment by phone. The request is recorded and a service advisor calls back within 2 working hours to confirm the exact slot. Walk-ins are welcome for oil changes and battery tests; other services are best booked in advance.',
  payment: 'Cash, mada, Visa, Mastercard and Apple Pay. No installment plans.',
  warranty: 'Labour is guaranteed for 3 months or 5,000 km, whichever comes first. Parts carry the manufacturer warranty.',
  pickup: 'Pickup and drop-off within Jeddah for SAR 50 each way, arranged when booking.',
  facilities: 'Free customer parking and a waiting lounge with Wi-Fi and coffee.',
  cancellation: 'Appointments can be cancelled or changed free of charge by calling us.',
  emergency:
    'We do not provide towing or roadside help. In an accident or if anyone is hurt, call emergency services on 911. If a car feels unsafe to drive, do not drive it.',
};

// FAQ list (15 items) used for testing and by the offline mock engine.
const FAQS = [
  { q: 'What are your timings?', a: `We are open ${KB.hours.summary}`, keywords: ['timing', 'timings', 'hours', 'open', 'close', 'closing', 'opening', 'what time'] },
  { q: 'Are you open on Friday?', a: 'Sorry, we are closed on Friday. We are open Saturday to Thursday from 8 AM to 8 PM.', keywords: ['friday', 'weekend'] },
  { q: 'Where are you located?', a: `We are at ${KB.address}.`, keywords: ['where', 'location', 'located', 'address', 'directions'] },
  { q: 'What services do you provide?', a: 'We do oil changes, periodic maintenance, AC service, brakes, batteries, tyres and alignment, computer diagnostics and car wash.', keywords: ['services', 'what do you do', 'what do you offer', 'provide'] },
  { q: 'How much is an oil change?', a: 'An oil and filter change starts from 150 riyals, or 250 riyals for fully synthetic oil, and takes about 45 minutes.', keywords: ['oil'] },
  { q: 'How much is the AC service?', a: 'An AC check and gas refill costs 199 riyals and takes about one hour.', keywords: ['ac', 'air conditioning', 'aircon', 'cooling'] },
  { q: 'How much does periodic maintenance cost?', a: 'Periodic maintenance starts from 350 riyals and takes about two hours; the final price depends on your car.', keywords: ['maintenance', 'periodic', '10000', '5000', '20000'] },
  { q: 'Which car brands do you service?', a: 'We service most Japanese, Korean and American brands like Toyota, Hyundai, Kia, Nissan and Ford; for European brands an advisor must confirm first.', keywords: ['brand', 'brands', 'toyota', 'hyundai', 'kia', 'nissan', 'honda', 'ford', 'bmw', 'mercedes', 'audi', 'which cars', 'my car'] },
  { q: 'Do I need an appointment?', a: 'Walk-ins are welcome for oil changes and battery tests, but other services are best booked in advance.', keywords: ['walk in', 'walk-in', 'need an appointment', 'without appointment'] },
  { q: 'What payment methods do you accept?', a: 'We accept cash, mada, Visa, Mastercard and Apple Pay.', keywords: ['pay', 'payment', 'card', 'cash', 'mada', 'apple pay', 'visa', 'installment'] },
  { q: 'Do you give a warranty?', a: 'Our labour is guaranteed for 3 months or 5,000 kilometres, and parts carry the manufacturer warranty.', keywords: ['warranty', 'guarantee'] },
  { q: 'Do you offer pickup and drop-off?', a: 'Yes, we can pick up and drop off your car within Jeddah for 50 riyals each way.', keywords: ['pickup', 'pick up', 'drop', 'collect', 'delivery', 'from home', 'from my home', 'from my house'] },
  { q: 'How long does a service take?', a: 'An oil change takes about 45 minutes and a full periodic service about two hours.', keywords: ['how long', 'duration', 'take'] },
  { q: 'Can I wait at the center?', a: 'Yes, we have a waiting lounge with free Wi-Fi and coffee, and free parking.', keywords: ['wait', 'lounge', 'wifi', 'parking', 'coffee'] },
  { q: 'Do you do accident or body repair?', a: 'Sorry, we do not do body work, painting or accident repair; we focus on mechanical service and maintenance.', keywords: ['body', 'paint', 'accident repair', 'dent', 'scratch', 'tint', 'windshield', 'insurance'] },
];

function kbAsText() {
  const lines = [];
  lines.push(`Business: ${KB.businessName} (${KB.disclaimer})`);
  lines.push(`Address: ${KB.address}`);
  lines.push(`Opening hours: ${KB.hours.summary} Last appointment slot: ${KB.hours.lastBooking}.`);
  lines.push('Services and prices:');
  for (const s of KB.services) lines.push(`- ${s.name}: ${s.price}, ${s.duration}.`);
  lines.push(`Price note: ${KB.pricesNote}`);
  lines.push(`Services NOT offered: ${KB.notOffered.join('; ')}.`);
  lines.push(`Brands: ${KB.brands}`);
  lines.push(`Appointments: ${KB.booking}`);
  lines.push(`Payment: ${KB.payment}`);
  lines.push(`Warranty: ${KB.warranty}`);
  lines.push(`Pickup and drop-off: ${KB.pickup}`);
  lines.push(`Facilities: ${KB.facilities}`);
  lines.push(`Cancellations: ${KB.cancellation}`);
  lines.push(`Safety and emergencies: ${KB.emergency}`);
  lines.push('Frequently asked questions:');
  for (const f of FAQS) lines.push(`- Q: ${f.q} A: ${f.a}`);
  return lines.join('\n');
}

module.exports = { KB, FAQS, kbAsText };
