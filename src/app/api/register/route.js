import { validAssignment } from "../../../../lib/branchStore";
import { NextResponse } from "next/server";
import { connectMongoDB } from "../../../../lib/mongodb";
import User from "../../../../models/user";
import bcrypt from 'bcryptjs'

export async function POST(req) {
    try {

        const { name, email, password , role , branch, country, employeeCode } = await req.json();
        if (!await validAssignment(country, branch)) {
            return NextResponse.json({ error: "กรุณาเลือกสาขาที่เปิดใช้งาน" }, { status: 400 });
        }
        const hashedPassword = await bcrypt.hash(password, 10);
        
        await connectMongoDB();
        await User.create({ name, email, password: hashedPassword, role, branch, country, employeeCode });

        return NextResponse.json({ message: "User registered."}, { status: 201 })

    } catch(error) {
        return NextResponse.json({ message: "An error occured while registrating the user." }, { status: 500 });
    }
}