// Masthead data for the about page's right-hand column (src/pages/about.astro):
// staff, editors, creative, and credits listings. The CMS (cms/) edits this
// file too, so keep `masthead` plain data; it leaves the comments in place.

export interface MastheadPerson {
  name: string;
  url?: string;
}

export interface MastheadEntry {
  role: string;
  people: MastheadPerson[];
}

export interface MastheadSection {
  heading?: string;
  entries: MastheadEntry[];
}

export const masthead: {
  staff: MastheadSection;
  editors: MastheadSection;
  creative: MastheadSection;
  credits: MastheadSection;
} = {
  // Staff section
  staff: {
    entries: [
      { role: "Editor-in-Chief & President", people: [{ name: "Swasti Singhai" }] },
      { role: "Managing Editor", people: [{ name: "Aarya Mukherjee" }] },
      { role: "Creative Director", people: [{ name: "Hayes Gaboury" }] },
      { role: "Associate Managing Editor", people: [{ name: "Elise Fisher" }] },
      { role: "Production Editor", people: [{ name: "Lea Karian" }] },
    ],
  },
  // Editors section
  editors: {
    heading: "Editors",
    entries: [
      {
        role: "Head Editors",
        people: [{ name: "Sam Grotenstein" }, { name: "Blue Burkett" }],
      },
      {
        role: "Editors",
        people: [{ name: "Tingri Monahan" }, { name: "Jolie Feld" }, { name: "Caleb Silver" }],
      },
      {
        role: "Night Editors",
        people: [
          { name: "Caroline Hunt" },
          { name: "Gabriela Afable" },
          { name: "Isabelle Risha" },
          { name: "Litong Deng" },
          { name: "Mia Slumskie" },
          { name: "Micah Tantiratpisan" },
        ],
      },
    ],
  },
  // Creative section
  creative: {
    heading: "Creative",
    entries: [
      {
        role: "Graphics editors", people: [
          { name: "Keira Lee" },
          { name: "Noelle Chang" }
        ]
      },
      {
        role: "Photo editors", people: [
          { name: "Ella Reed" },
          { name: "Joe Zheng" }
        ]
      },
    ],
  },
  // Credits section
  credits: {
    heading: "Credits",
    entries: [
      {
        role: "Website by",
        people: [
          { name: "Joever Orillosa" },
          { name: "Siddhartha Chatterjee" },
          {
            name: "Brendan Raykoff",
            url: "https://raykoff.org/"
          }
        ],
      },
      {
        role: "Logo by",
        people: [{ name: "Alyssa Nguyen" }],
      },
      {
        role: "Founding Editors",
        people: [
          { name: "Clara Brownstein" },
          { name: "Ananya Rupanagunta" },
          { name: "Aarya Mukherjee" },
          { name: "Elise Fisher" },
          { name: "Sam Grotenstein" },
          { name: "Stella Merims" },
        ],
      },
    ],
  },
};
