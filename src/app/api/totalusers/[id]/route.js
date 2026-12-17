import { validAssignment } from "../../../../../lib/branchStore";
import { connectMongoDB } from "../../../../../lib/mongodb";
import User from "../../../../../models/user";
import { NextResponse } from "next/server";
import bcrypt from 'bcryptjs'

export async function GET(req, { params }) {
    const { id } = await params;
    await connectMongoDB();
    const user = await User.findOne({ _id: id }).select("-password");
    return NextResponse.json({ user }, { status: 200 });
}

export async function PUT(req, { params }) {
    const { id } = await params;
    const { newName: name, newEmail: email, newPassword: password, newRole: role, newBranch: branch, newCountry: country, newEmployeeCode: employeeCode } = await req.json();
    await connectMongoDB();
    const previous = await User.findById(id).select("country branch password");
    if (!previous) return NextResponse.json({ error: "ไม่พบพนักงาน" }, { status: 404 });
    if (!await validAssignment(country, branch, previous)) {
        return NextResponse.json({ error: "กรุณาเลือกสาขาที่เปิดใช้งาน" }, { status: 400 });
    }
    const changes = { name, email, role, branch, country, employeeCode };
    if (password && password !== previous.password) changes.password = await bcrypt.hash(password, 10);
    await User.findByIdAndUpdate(id, changes);
    return NextResponse.json({ message: "User updated" }, { status: 200 })
}