// SHA-256 digests of the reviewed versioned migration files.
export const hostedMigrations = [
  {
    version: "0001",
    file: "0001_hosted_quiz_prototype.sql",
    checksum:
      "c508a75a1c92f5d3b20bc83ec4e9f8160612aa600f38230260e1dc913beb8118",
  },
  {
    version: "0002",
    file: "0002_hosted_live_reports.sql",
    checksum:
      "f65029e970d35fc1a4dc329726a1c7c28df9b91539ed018896945237db023f51",
  },
  {
    version: "0003",
    file: "0003_hosted_assignments.sql",
    checksum:
      "aca9f6ca085696bc87720425197eb2e4e79f15a1cb05b8512a40f99c8d613d5d",
  },
] as const;
