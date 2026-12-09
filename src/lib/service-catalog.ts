// The ESG service catalog: the 20 active categories -> services -> subservices, transcribed from Appendix A of
// "ESG Registration Service Selection — 23 Categories" (v1.0, 2 November 2026), less the three categories that
// ESG-DEF-015 retired afterwards (RETIRED_CATEGORY_IDS; migration 0045 switched them off).
//
// IDs are STABLE and never reused: c<category>s<service>u<subservice> (c12s05u02). The numbers are written out
// below because they no longer follow list order: an entry keeps an earlier id only where its name is unchanged,
// everything else got the next free number. Array order is display order. To change the catalog, add entries with
// new numbers and write a new migration; migration 0046 is generated from this file by
// scripts/gen-catalog-update.mjs, and a test fails if the database and this file drift apart.
//
// `regulated` services (childcare, passenger and pet transport, pet boarding, electrical, plumbing, gas and HVAC,
// construction and property trades, beauty and massage) can be recorded but are not matched in helper search
// until a verification/eligibility control exists (spec FR-16 and safety note).

export type CatalogSubservice = { id: string; name: string };
export type CatalogService = { id: string; name: string; regulated: boolean; subservices: CatalogSubservice[] };
export type CatalogCategory = { id: string; name: string; services: CatalogService[] };

// [service number, service name, "<number> <subservice name>"[], "regulated"?]
type RawService = [string, string, string[]] | [string, string, string[], "regulated"];
type RawCategory = [string, string, RawService[]];

const RAW: RawCategory[] = [
  ["c01", "Home Cleaning & Housekeeping", [
    ["01", "General Cleaning", ["07 Regular cleaning", "08 One-time cleaning", "02 Deep cleaning", "09 Move-in cleaning", "10 Move-out cleaning", "11 Post-renovation cleaning", "12 Vacation rental cleaning"]],
    ["06", "Room Cleaning", ["01 Kitchen cleaning", "02 Bathroom cleaning", "03 Bedroom cleaning", "04 Living room cleaning", "05 Basement cleaning", "06 Garage cleaning", "07 Balcony cleaning"]],
    ["07", "Specialized Cleaning", ["01 Window cleaning", "02 Carpet cleaning", "03 Rug cleaning", "04 Upholstery cleaning", "05 Mattress cleaning", "06 Oven cleaning", "07 Refrigerator cleaning", "08 Tile and grout cleaning", "09 Disinfection"]],
    ["08", "Laundry & Housekeeping", ["01 Laundry washing", "02 Laundry folding", "03 Ironing", "04 Bed linen changing", "05 Dishwashing", "06 Household tidying"]],
    ["09", "Commercial Cleaning", ["01 Office cleaning", "02 Retail cleaning", "03 Restaurant cleaning", "04 Post-event cleaning"]],
  ]],
  ["c02", "Furniture Assembly & Installation", [
    ["01", "Furniture Assembly", ["07 Bed assembly", "08 Desk assembly", "09 Chair assembly", "10 Table assembly", "11 Dresser assembly", "12 Wardrobe assembly", "13 Bookshelf assembly", "14 Cabinet assembly", "15 IKEA furniture assembly"]],
    ["05", "Outdoor Assembly", ["01 Patio furniture", "02 Barbecue grill assembly", "03 Gazebo assembly", "04 Outdoor playset assembly", "05 Shed assembly"]],
    ["06", "Equipment Assembly", ["01 Exercise equipment", "02 Treadmill assembly", "03 Stationary bike assembly", "04 Toy assembly", "05 Crib assembly"]],
    ["07", "Mounting & Hanging", ["01 TV mounting", "02 Picture hanging", "03 Mirror mounting", "04 Shelf installation", "05 Curtain rod installation", "06 Blind installation", "07 Whiteboard mounting"]],
    ["08", "Furniture Disassembly", ["01 Bed disassembly", "02 Desk disassembly", "03 Wardrobe disassembly", "04 Furniture relocation preparation"]],
  ]],
  ["c03", "Handyman & Minor Repairs", [
    ["06", "General Repairs", ["01 Door repair", "02 Door handle replacement", "03 Cabinet repair", "04 Drawer repair", "05 Furniture repair", "06 Hinge replacement", "07 Screen repair"]],
    ["07", "Walls & Surfaces", ["01 Drywall patching", "02 Small hole repair", "03 Caulking", "04 Grout repair", "05 Tile repair", "06 Weatherstripping"]],
    ["08", "Painting & Decorating", ["01 Interior painting", "02 Exterior painting", "03 Touch-up painting", "04 Wallpaper installation", "05 Wallpaper removal", "06 Fence staining", "07 Deck staining"]],
    ["09", "Carpentry", ["01 Trim repair", "02 Baseboard installation", "03 Shelving repair", "04 Wooden furniture repair", "05 Minor fence repair"]],
    ["10", "Hardware Installation", ["01 Door lock installation", "02 Doorbell installation", "03 Cabinet hardware", "04 Hooks and hangers", "05 Child safety locks"]],
  ]],
  ["c04", "Moving, Lifting & Hauling", [
    ["06", "Moving Assistance", ["01 Apartment moving", "02 House moving", "03 Office moving", "04 Single-item moving", "05 Student moving", "06 Storage unit moving"]],
    ["07", "Lifting & Loading", ["01 Furniture lifting", "02 Couch moving", "03 Mattress moving", "04 Appliance moving", "05 Loading trucks", "06 Unloading trucks", "07 Moving boxes"]],
    ["05", "Packing & Unpacking", ["05 Packing boxes", "06 Unpacking boxes", "07 Wrapping furniture", "08 Labeling boxes", "09 Organizing moving supplies"]],
    ["08", "Delivery & Transportation", ["01 Furniture delivery", "02 Marketplace purchase pickup", "03 Large-item delivery", "04 Retail store pickup", "05 Construction materials delivery"]],
    ["03", "Junk Removal", ["05 Furniture disposal", "06 Appliance disposal", "07 Mattress disposal", "08 Cardboard removal", "09 Garage junk removal", "10 Donation transport", "11 Yard waste removal"]],
  ]],
  ["c05", "Errands, Shopping & Local Delivery", [
    ["01", "Grocery & Shopping", ["01 Grocery shopping", "06 Grocery pickup", "07 Convenience store pickup", "08 Household supplies shopping", "09 Personal shopping"]],
    ["06", "Pickup & Drop-off", ["01 Prescription pickup", "02 Parcel pickup", "03 Parcel drop-off", "04 Document delivery", "05 Dry-cleaning pickup", "06 Laundry drop-off", "07 Store returns"]],
    ["07", "Food & Gifts", ["01 Restaurant food pickup", "02 Coffee pickup", "03 Bakery pickup", "04 Gift delivery", "05 Flower delivery", "06 Party supplies pickup"]],
    ["08", "Administrative Errands", ["01 Post office visit", "02 Library book returns", "03 Waiting in line", "04 Document submission", "05 Key drop-off", "06 Printing pickup"]],
    ["09", "Local Courier", ["01 Same-day delivery", "02 Small package delivery", "03 Business courier", "04 Forgotten-item delivery", "05 Pet supply delivery"]],
  ]],
  ["c06", "Lawn, Garden & Landscaping", [
    ["01", "Lawn Care", ["06 Lawn mowing", "07 Lawn edging", "08 Weed removal", "09 Grass trimming", "10 Lawn watering", "11 Lawn fertilization"]],
    ["06", "Gardening", ["01 Flower planting", "02 Vegetable planting", "03 Garden weeding", "04 Mulching", "05 Soil preparation", "06 Plant repotting", "07 Plant watering"]],
    ["07", "Trees & Shrubs", ["01 Hedge trimming", "02 Shrub pruning", "03 Small branch cleanup", "04 Tree trimming", "05 Tree removal"]],
    ["08", "Yard Cleanup", ["01 Leaf raking", "02 Leaf removal", "03 Branch pickup", "04 Garden debris removal", "05 Seasonal yard cleanup"]],
    ["09", "Outdoor Surface Care", ["01 Patio cleaning", "02 Driveway cleaning", "03 Deck cleaning", "04 Pressure washing", "05 Gutter cleaning"]],
  ]],
  ["c07", "Snow, Ice & Seasonal Outdoor", [
    ["01", "Snow Removal", ["06 Driveway shoveling", "07 Sidewalk shoveling", "08 Walkway clearing", "09 Snowblower service", "10 Vehicle snow clearing"]],
    ["02", "Ice Management", ["04 Sidewalk salting", "05 Driveway de-icing", "06 Ice chipping", "07 Entryway safety clearing"]],
    ["04", "Seasonal Cleanup", ["05 Spring cleanup", "06 Fall cleanup", "07 Storm debris removal", "08 Winter yard preparation"]],
    ["06", "Holiday Exterior", ["01 Christmas lights installation", "02 Holiday lights removal", "03 Outdoor decoration setup", "04 Decoration removal"]],
  ]],
  ["c08", "Pet Care & Animal Services", [
    ["01", "Dog Walking", ["05 15-minute walk", "06 30-minute walk", "07 60-minute walk", "08 Group walking", "09 Puppy walking", "10 Senior dog walking"]],
    ["02", "Pet Sitting", ["05 Dog sitting", "06 Cat sitting", "07 Bird sitting", "08 Rabbit sitting", "09 Small animal sitting", "10 House sitting with pets", "11 Overnight pet sitting"]],
    ["07", "Pet Visits", ["01 Drop-in visits", "02 Pet feeding", "03 Water refill", "04 Puppy potty breaks", "05 Pet companionship"]],
    ["08", "Pet Boarding & Daycare", ["01 Dog boarding", "02 Cat boarding", "03 Doggy daycare", "04 Puppy daycare", "05 In-home pet daycare"], "regulated"],
    ["09", "Pet Grooming", ["01 Dog bathing", "02 Pet brushing", "03 Nail trimming", "04 Coat grooming", "05 Ear cleaning", "06 Pet waste cleanup", "07 Litter box cleaning"]],
    ["10", "Pet Transport", ["01 Vet appointment transport", "02 Groomer transport", "03 Pet pickup", "04 Pet drop-off", "05 Pet supply pickup"], "regulated"],
    ["11", "Pet Training & Specialized Care", ["01 Basic obedience", "02 Puppy training", "03 Leash training", "04 Behavior training", "05 Senior pet assistance", "06 Aquarium care", "07 Lost pet search help"]],
  ]],
  ["c09", "Childcare & Family Assistance", [
    ["05", "Babysitting", ["01 Occasional babysitting", "02 Date-night babysitting", "03 Weekend babysitting", "04 After-school supervision", "05 Mother's helper"], "regulated"],
    ["06", "Child Transportation", ["01 School pickup", "02 Activity drop-off", "03 Supervised child escort"], "regulated"],
    ["07", "Family Support", ["01 Homework supervision", "02 Children's activity assistance", "03 Toy organization", "04 Baby supplies errands"], "regulated"],
  ]],
  ["c11", "Personal Assistance & Home Organization", [
    ["06", "Home Organization", ["01 Closet organization", "02 Pantry organization", "03 Kitchen organization", "04 Garage organization", "05 Storage organization", "06 Decluttering"]],
    ["07", "Personal Errands", ["01 Appointment scheduling", "02 Waiting for deliveries", "03 Queue waiting", "04 Gift shopping", "05 Personal shopping", "06 Key exchange"]],
    ["08", "Meal Assistance", ["01 Meal preparation", "02 Basic cooking", "03 Ingredient preparation", "04 Meal packing", "05 Kitchen cleanup"]],
    ["09", "Personal Administration", ["01 Paperwork sorting", "02 Document filing", "03 Mail sorting", "04 Calendar organization", "05 Travel booking assistance"]],
    ["10", "House Sitting", ["01 Vacation home checks", "02 Mail collection", "03 Plant watering", "04 Property walkthrough", "05 Key handoff"]],
  ]],
  ["c12", "Technology & Electronics", [
    ["01", "Computer Assistance", ["07 Computer setup", "08 Laptop setup", "09 Software installation", "10 Operating system troubleshooting", "11 Data transfer", "12 Printer setup"]],
    ["02", "Mobile Devices", ["07 Phone setup", "08 Tablet setup", "09 App installation", "10 Account setup", "11 Phone data transfer", "12 Basic phone training"]],
    ["03", "Internet & Networking", ["06 Wi-Fi setup", "07 Router installation", "08 Wi-Fi troubleshooting", "09 Mesh network setup", "10 Internet device connection"]],
    ["07", "Entertainment Electronics", ["01 Smart TV setup", "02 Streaming device setup", "03 Home theater setup", "04 Gaming console setup", "05 Speaker setup"]],
    ["04", "Smart Home", ["06 Smart doorbell setup", "07 Smart light setup", "08 Smart thermostat setup", "09 Voice assistant setup", "10 Smart camera setup"]],
    ["08", "Digital Assistance", ["01 Document scanning", "02 File organization", "03 Cloud storage setup", "04 Email setup", "05 Spreadsheet assistance"]],
    ["05", "App & Software Testing", ["01 User Experience & Usability Testing", "02 Mobile App Testing (iOS / Android)", "03 Website & Web App Testing", "04 Functional Software Testing", "05 Bug Testing & Verification", "06 Game Testing", "07 AI Software Testing", "09 Performance & Compatibility Testing", "10 Security & Privacy Testing", "11 Automation & API Testing", "08 Beta & Product Research Testing"]],
  ]],
  ["c13", "Tutoring, Teaching & Coaching", [
    ["01", "Academic Tutoring", ["07 Math tutoring", "08 Science tutoring", "09 English tutoring", "10 Reading help", "04 Homework help", "11 Test preparation"]],
    ["07", "Language Learning", ["01 English lessons", "02 French lessons", "03 Spanish lessons", "04 Other language lessons", "05 Conversation practice"]],
    ["05", "Technology Lessons", ["01 Computer basics", "05 Smartphone lessons", "06 Spreadsheet lessons", "07 Coding lessons", "08 Digital literacy"]],
    ["08", "Music & Arts", ["01 Piano lessons", "02 Guitar lessons", "03 Singing lessons", "04 Drawing lessons", "05 Painting lessons"]],
    ["09", "Sports & Dance", ["01 Volleyball coaching", "02 Soccer coaching", "03 Tennis coaching", "04 Dance lessons", "05 Yoga instruction", "06 Fitness coaching"]],
    ["10", "Career Coaching", ["01 Resume review", "02 Interview preparation", "03 Job search assistance", "04 Public speaking practice"]],
  ]],
  ["c14", "Events, Parties & Entertainment", [
    ["06", "Event Setup", ["01 Table setup", "02 Chair setup", "03 Decoration setup", "04 Balloon decoration", "05 Lighting setup", "06 Equipment setup"]],
    ["07", "Event Support", ["01 Event assistant", "02 Guest check-in", "03 Serving assistance", "04 Party coordination", "05 Ticket checking"]],
    ["08", "Event Cleanup", ["01 Party cleanup", "02 Venue cleanup", "03 Decoration removal", "04 Furniture breakdown", "05 Trash removal"]],
    ["09", "Creative Event Services", ["01 Event photography", "02 Videography", "03 DJ services", "04 Face painting", "05 Photo booth assistance", "06 Invitation design"]],
    ["10", "Special Events", ["01 Birthday party assistance", "02 Wedding assistance", "03 Baby shower setup", "04 Corporate event support", "05 Holiday party support"]],
  ]],
  ["c15", "Automotive & Bicycle Services", [
    ["06", "Car Cleaning", ["01 Exterior washing", "02 Interior vacuuming", "03 Interior detailing", "04 Window cleaning", "05 Seat cleaning"]],
    ["07", "Basic Vehicle Assistance", ["01 Tire inflation", "02 Battery jump-start", "03 Windshield washer refill", "04 Vehicle pickup", "05 Vehicle drop-off"]],
    ["08", "Vehicle Maintenance", ["01 Oil change", "02 Tire change", "03 Battery replacement", "04 Brake service", "05 Vehicle diagnostics"]],
    ["03", "Bicycle Services", ["05 Bike assembly", "06 Bike cleaning", "02 Flat tire repair", "07 Chain lubrication", "08 Brake adjustment", "09 Bike tune-up"]],
    ["09", "Vehicle Transport", ["01 Airport rides", "02 Local rides", "03 Vehicle delivery", "04 Auto parts pickup"], "regulated"],
  ]],
  ["c16", "Plumbing, Electrical & HVAC", [
    ["07", "Plumbing", ["01 Faucet repair", "02 Sink repair", "03 Drain cleaning", "04 Toilet repair", "05 Pipe repair", "06 Water heater service", "07 Fixture installation"], "regulated"],
    ["08", "Electrical", ["01 Light fixture installation", "02 Outlet repair", "03 Switch replacement", "04 Ceiling fan installation", "05 Electrical troubleshooting", "06 Wiring"], "regulated"],
    ["09", "Heating & Cooling", ["01 Air conditioner servicing", "02 Furnace servicing", "03 Thermostat installation", "04 Vent cleaning", "05 HVAC inspection"], "regulated"],
    ["10", "Appliance Services", ["01 Washing machine repair", "02 Dryer repair", "03 Dishwasher repair", "04 Refrigerator repair", "05 Oven repair", "06 Appliance installation"]],
    ["11", "Specialized Mechanical", ["01 Gas line services", "02 Boiler repair", "03 Water filtration installation", "04 Dryer vent cleaning"], "regulated"],
  ]],
  ["c17", "Construction, Renovation & Skilled Trades", [
    ["07", "Flooring", ["01 Laminate installation", "02 Vinyl installation", "03 Tile installation", "04 Hardwood flooring", "05 Floor repair"]],
    ["08", "Roofing & Exterior", ["01 Roof repair", "02 Gutter installation", "03 Siding repair", "04 Window installation", "05 Door installation"], "regulated"],
    ["09", "Construction", ["01 Framing", "02 Drywall installation", "03 Demolition", "04 Masonry", "05 Concrete work", "06 Deck construction", "07 Fence construction"], "regulated"],
    ["10", "Renovation", ["01 Bathroom renovation", "02 Kitchen renovation", "03 Basement finishing", "04 Interior remodeling"], "regulated"],
    ["11", "Specialized Property Services", ["01 Locksmith", "02 Garage door repair", "03 Pest control", "04 Home inspection", "05 Pool maintenance", "06 Security system installation"], "regulated"],
  ]],
  ["c18", "Beauty, Wellness & Fitness", [
    ["06", "Hair Services", ["01 Haircut", "02 Hair styling", "03 Blowout", "04 Hair coloring", "05 Braiding"]],
    ["07", "Beauty Services", ["01 Makeup", "02 Manicure", "03 Pedicure", "04 Nail art", "05 Skincare consultation"], "regulated"],
    ["08", "Wellness", ["01 Massage", "02 Yoga", "03 Meditation coaching", "04 Stretching instruction"], "regulated"],
    ["09", "Fitness", ["01 Personal training", "02 Strength coaching", "03 Running coaching", "04 Sports conditioning"]],
    ["10", "Fashion & Styling", ["01 Wardrobe consultation", "02 Personal styling", "03 Clothing alterations", "04 Makeup lessons"]],
  ]],
  ["c19", "Business, Office & Administrative", [
    ["06", "Administrative Support", ["01 Data entry", "02 Document scanning", "03 File organization", "04 Scheduling", "05 Virtual assistance", "06 Spreadsheet formatting"]],
    ["07", "Bookkeeping & Office Accounts", ["01 Bookkeeping", "02 Invoice processing", "03 Expense tracking", "04 Payroll administration"]],
    ["08", "Marketing & Sales", ["01 Social media management", "02 SEO assistance", "03 Marketing research", "04 Content planning", "05 Lead generation"]],
    ["09", "Design & Creative", ["01 Graphic design", "02 Logo design", "03 Presentation design", "04 Photo editing", "05 Video editing"]],
    ["10", "Writing & Language", ["01 Copywriting", "02 Proofreading", "03 Translation", "04 Resume writing", "05 Transcription"]],
    ["11", "Web & Software", ["01 Website updates", "02 Website design", "03 App development", "04 Software troubleshooting", "05 Technical support"]],
    ["12", "Office Operations", ["01 Office furniture assembly", "02 Office moving", "03 Office cleaning", "04 Inventory counting", "05 Document delivery"]],
  ]],
  ["c20", "Photography, Video & Creative Arts", [
    ["01", "Photography", ["06 Portrait photography", "07 Headshots", "08 Product photography", "09 Real estate photography", "10 Event photography", "11 Pet photography"]],
    ["06", "Video Services", ["01 Event videography", "02 Video editing", "03 Short-form video creation", "04 Product videos", "05 Social media videos"]],
    ["07", "Art & Crafts", ["01 Custom artwork", "02 Craft assistance", "03 Sewing", "04 Embroidery", "05 Costume making", "06 Gift wrapping"]],
    ["08", "Design", ["01 Invitation design", "02 Poster design", "03 Flyer design", "04 Digital illustration", "05 Photo retouching"]],
  ]],
  ["c21", "Travel, Vacation & Property Management", [
    ["05", "Vacation Home Care", ["01 Property checks", "02 Mail collection", "03 Plant watering", "04 Security walkthrough", "05 Key exchange"]],
    ["06", "Rental Property Support", ["01 Guest check-in", "02 Guest check-out", "03 Rental cleaning", "04 Linen change", "05 Supply restocking"]],
    ["07", "Travel Assistance", ["01 Airport transportation", "02 Luggage assistance", "03 Travel planning", "04 Packing assistance"], "regulated"],
    ["08", "Property Maintenance", ["01 Minor repairs", "02 Seasonal inspections", "03 Yard checks", "04 Snow removal coordination"]],
  ]],
];

// What members can select, search and be matched on.
export const CATALOG: CatalogCategory[] = RAW.map(([categoryId, name, services]) => ({
  id: categoryId,
  name,
  services: services.map(([serviceNumber, serviceName, subs, flag]) => {
    const serviceId = `${categoryId}s${serviceNumber}`;
    return {
      id: serviceId,
      name: serviceName,
      regulated: flag === "regulated",
      subservices: subs.map((entry) => ({ id: `${serviceId}u${entry.slice(0, 2)}`, name: entry.slice(3) })),
    };
  }),
}));

// Retired by ESG-DEF-015: Senior & Adult Assistance, Agricultural / Rural & Recreational, Cooking / Baking & Food.
// Their ids are never reused.
export const RETIRED_CATEGORY_IDS: readonly string[] = ["c10", "c22", "c23"];

// Lookups by id, built once.
export const CATEGORY_BY_ID = new Map(CATALOG.map((category) => [category.id, category]));
export const SERVICE_BY_ID = new Map(CATALOG.flatMap((category) => category.services.map((service) => [service.id, { service, category }] as const)));
export const SUBSERVICE_BY_ID = new Map(CATALOG.flatMap((category) => category.services.flatMap((service) =>
  service.subservices.map((sub) => [sub.id, { sub, service, category }] as const))));
