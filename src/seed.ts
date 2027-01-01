import type { PortfolioData } from './types';

export function createSeedData(): PortfolioData {
  return {
    version: 2,
    visitorMode: true,
    profile: {
  "artistName": "Studio Archive",
  "location": "India",
  "email": "",
  "instagramHandle": "",
  "instagramUrl": "",
  "aboutHeadline": "A place to turn the pages of an artist’s sketchbook.",
  "aboutParagraphs": [
    "I’m Rishi Sharma, a developer based in India. I built Studio Archive because I wanted people to see the pages around a finished drawing, too. A quick study on one page can make you look twice at the next.",
    "In Sketchbooks, you can read each book in the order the artist chose. Collections brings together the latest public work. Open a drawing to look closer at the lines, then follow it back to the book it came from.",
    "Artists choose what to share, set starting prices and decide which offers to accept. You can leave a comment, ask about a commission or use the artwork registry to check a credit."
  ],
  "aboutPhotoUrl": "",
  "commissionsStatus": "Contact the studio",
  "commissionsIntro": "Use this form to ask about a drawing, propose a commission or contact Rishi about Studio Archive.",
  "commissionsNotes": [
    "For a commission, include the subject, format, budget and preferred date.",
    "For an existing work, include the sketchbook title or image ID.",
    "For privacy or copyright requests, describe the issue and include the relevant link. Please leave out passwords and payment details."
  ],
  "newsletterText": "Sign up for occasional news about new sketchbooks and drawings. You can unsubscribe through the contact form."
},
    cv: [
  {
    "id": "studio",
    "heading": "Selected work",
    "entries": [
      {
        "id": "archive",
        "year": "Studio Archive",
        "text": "Built the sketchbook reader and gallery. Artists can arrange pages, sign uploads and choose which books to publish."
      },
      {
        "id": "registry",
        "year": "Art registry",
        "text": "Created a public lookup for artwork IDs and a private record of uploads for artists."
      },
      {
        "id": "tools",
        "year": "Artist tools",
        "text": "Built the tools for comments, price offers, commission requests and Premium downloads."
      }
    ]
  },
  {
    "id": "education",
    "heading": "Education",
    "entries": [
      {
        "id": "bca",
        "year": "2025 – present",
        "text": "Bachelor of Computer Applications (BCA)",
        "location": "India"
      }
    ]
  },
  {
    "id": "skills",
    "heading": "Technical skills",
    "entries": [
      {
        "id": "frontend",
        "year": "Interface",
        "text": "React, TypeScript, CSS and Canvas"
      },
      {
        "id": "backend",
        "year": "Backend",
        "text": "Cloudflare Workers, R2 storage and API development"
      }
    ]
  }
],
    sketchbooks: [],
    collections: [],
    newsletterSubscribers: [],
    inquiries: [],
  };
}
